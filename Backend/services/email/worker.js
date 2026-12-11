// Email outbox worker: sends committed outbox rows, outside any ingestion transaction.
//
// - Claims due rows with FOR UPDATE SKIP LOCKED and a lease, so several backend instances (or a
//   restart) never send the same row concurrently; a row whose lease expired (worker crashed
//   mid-send) is claimed again. That is at-least-once: after an ambiguous failure the email may
//   arrive twice. The provider idempotency key (= delivery_key) reduces, but cannot eliminate, that.
// - Each attempt has a timeout. Transient failures retry with bounded exponential backoff + jitter;
//   permanent failures and exhausted attempts end as FAILED (visible via GET /alerts/email-deliveries).
// - A provider outage only delays mail: ingestion, command acks and local protection never wait on it.
// - Errors stored on rows are sanitized (no addresses, no keys, no provider bodies).

const crypto = require("node:crypto");
const { checkStillEligible } = require("./outbox");
const { emailConfig } = require("./senders");

function num(name, fallback) {
  const raw = process.env[name];
  const n = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(n) ? n : fallback;
}

function workerConfig() {
  return {
    pollMs: num("EMAIL_WORKER_POLL_MS", 5000),
    batchSize: Math.max(1, num("EMAIL_WORKER_BATCH", 10)),
    leaseSeconds: Math.max(5, num("EMAIL_WORKER_LEASE_SECONDS", 60)),
    timeoutMs: Math.max(100, num("EMAIL_SEND_TIMEOUT_MS", 10000)),
    backoffBaseSeconds: Math.max(1, num("EMAIL_RETRY_BASE_SECONDS", 30)),
    backoffMaxSeconds: Math.max(1, num("EMAIL_RETRY_MAX_SECONDS", 3600)),
    maxAgeHours: Math.max(1, num("EMAIL_MAX_AGE_HOURS", 24)),
  };
}

function sanitizeError(err) {
  const code = typeof err?.code === "string" ? err.code.replace(/[^A-Z0-9_]/gi, "").slice(0, 40) : "SEND_FAILED";
  const msg = String(err?.message || "send failed")
    .replace(/[^\s@]+@[^\s@]+/g, "[address]")
    .replace(/[A-Za-z0-9_\-]{24,}/g, "[redacted]")
    .slice(0, 160);
  return `${code}: ${msg}`;
}

function backoffSeconds(attempts, cfg, rng = Math.random) {
  const raw = Math.min(cfg.backoffMaxSeconds, cfg.backoffBaseSeconds * 2 ** Math.max(0, attempts - 1));
  const jitter = raw * 0.2 * (rng() * 2 - 1);
  return Math.max(1, Math.round(raw + jitter));
}

class EmailWorker {
  constructor({ pool, sender, from = emailConfig().from, workerId = `w-${crypto.randomUUID().slice(0, 8)}`, log = console, config = workerConfig() }) {
    this.pool = pool;
    this.sender = sender;
    this.from = from;
    this.workerId = workerId;
    this.log = log;
    this.cfg = config;
    this.timer = null;
    this.running = null;
    this.stopped = false;
  }

  start() {
    if (!this.sender) return false;
    this.stopped = false;
    const tick = async () => {
      if (this.stopped) return;
      this.running = this.runOnce().catch((e) => this.log.error("Email worker error:", e.message));
      await this.running;
      this.running = null;
      if (!this.stopped) {
        this.timer = setTimeout(tick, this.cfg.pollMs);
        this.timer.unref?.();
      }
    };
    this.timer = setTimeout(tick, 0);
    this.timer.unref?.();
    return true;
  }

  // Lets an in-flight batch finish (each send is bounded by the timeout), then stops.
  async stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.running) await this.running;
  }

  async expireOld() {
    await this.pool.query(
      `UPDATE email_outbox SET status = 'CANCELLED', cancelled_reason = 'EXPIRED_UNSENT', updated_at = NOW(),
              lease_owner = NULL, lease_expires_at = NULL
       WHERE status IN ('PENDING', 'SENDING') AND created_at < NOW() - make_interval(hours => $1::int)
         AND (status = 'PENDING' OR lease_expires_at < NOW())`,
      [this.cfg.maxAgeHours]
    );
  }

  async claim(limit = this.cfg.batchSize) {
    const r = await this.pool.query(
      `UPDATE email_outbox
       SET status = 'SENDING', lease_owner = $1, lease_expires_at = NOW() + make_interval(secs => $2::int),
           attempts = attempts + 1, updated_at = NOW()
       WHERE id IN (
         SELECT id FROM email_outbox
         WHERE (status = 'PENDING' AND next_attempt_at <= NOW())
            OR (status = 'SENDING' AND lease_expires_at < NOW())
         ORDER BY next_attempt_at, id
         LIMIT $3
         FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [this.workerId, Math.max(this.cfg.leaseSeconds, Math.ceil(this.cfg.timeoutMs / 1000) + 5), limit]
    );
    return r.rows;
  }

  // Claims just before each send so untouched rows cannot outlive a batch lease.
  async runOnce() {
    const summary = { claimed: 0, sent: 0, retried: 0, failed: 0, cancelled: 0, skipped: 0 };
    if (!this.sender) return summary;
    await this.expireOld();
    for (let i = 0; i < this.cfg.batchSize; i++) {
      const [row] = await this.claim(1);
      if (!row) break;
      summary.claimed++;
      const outcome = await this.process(row);
      summary[outcome]++;
    }
    return summary;
  }

  async process(row) {
    const mine = [row.id, this.workerId];
    const owned = await this.pool.query(`UPDATE email_outbox
      SET lease_expires_at = NOW() + make_interval(secs => $3::int)
      WHERE id = $1 AND lease_owner = $2 AND status = 'SENDING' AND lease_expires_at > NOW()
      RETURNING id`, [...mine, Math.max(this.cfg.leaseSeconds, Math.ceil(this.cfg.timeoutMs / 1000) + 5)]);
    if (!owned.rows.length) return "skipped";
    const eligible = await checkStillEligible(this.pool, row);
    if (!eligible.send) {
      await this.pool.query(
        `UPDATE email_outbox SET status = 'CANCELLED', cancelled_reason = $3, lease_owner = NULL, lease_expires_at = NULL,
                body_text = CASE WHEN kind = 'VERIFY' THEN '[redacted]' ELSE body_text END, updated_at = NOW()
         WHERE id = $1 AND lease_owner = $2`,
        [...mine, eligible.reason]
      );
      return "cancelled";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    try {
      const text = eligible.note ? `${row.body_text}\n\n${eligible.note}` : row.body_text;
      const result = await this.sender.send({
        to: row.recipient,
        from: this.from,
        subject: row.subject,
        text,
        idempotencyKey: row.delivery_key,
        signal: controller.signal,
      });
      await this.pool.query(
        `UPDATE email_outbox SET status = 'SENT', sent_at = NOW(), provider = $3, provider_message_id = $4,
                last_error = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW(),
                body_text = CASE WHEN kind = 'VERIFY' THEN '[redacted]' ELSE body_text END
         WHERE id = $1 AND lease_owner = $2`,
        [...mine, this.sender.name, result?.providerMessageId ?? null]
      );
      return "sent";
    } catch (err) {
      const error = controller.signal.aborted ? Object.assign(new Error("timed out"), { code: "TIMEOUT" }) : err;
      const permanent = Boolean(error.permanent);
      if (permanent || row.attempts >= row.max_attempts) {
        await this.pool.query(
          `UPDATE email_outbox SET status = 'FAILED', last_error = $3, provider = $4, lease_owner = NULL,
                  lease_expires_at = NULL, updated_at = NOW(),
                  body_text = CASE WHEN kind = 'VERIFY' THEN '[redacted]' ELSE body_text END
           WHERE id = $1 AND lease_owner = $2`,
          [...mine, sanitizeError(error), this.sender.name]
        );
        return "failed";
      }
      await this.pool.query(
        `UPDATE email_outbox SET status = 'PENDING', last_error = $3, provider = $4, lease_owner = NULL,
                lease_expires_at = NULL, next_attempt_at = NOW() + make_interval(secs => $5::int), updated_at = NOW()
         WHERE id = $1 AND lease_owner = $2`,
        [...mine, sanitizeError(error), this.sender.name, backoffSeconds(row.attempts, this.cfg)]
      );
      return "retried";
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { EmailWorker, workerConfig, backoffSeconds, sanitizeError };
