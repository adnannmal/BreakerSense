const crypto = require("node:crypto");
const express = require("express");
const { pool } = require("../db");
const { requireAuth } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rateLimit");
const { withTransaction } = require("../services/tx");
const { emailConfig, isValidEmail } = require("../services/email/senders");
const { enqueueAccountEmail, cancelPending, serializeDelivery, maskEmail, ALERT_KINDS } = require("../services/email/outbox");
const { verificationEmail, testEmail } = require("../services/email/templates");

const router = express.Router();
const SEVERITIES = new Set(["Low", "Medium", "High"]);
const PREFERENCE_KEYS = new Set(["in_app_enabled", "email_enabled", "email_recovery_enabled"]);
const CODE_TTL_MINUTES = 30;
const CODE_MAX_ATTEMPTS = 5;
const RESEND_MIN_SECONDS = 60;

// Email is a capability only when a provider and sender are configured on the server.
function capabilities() {
  return { in_app: true, appliance_updates: false, anomaly_alerts: false, email: emailConfig().configured };
}

router.use(requireAuth);

// Legacy-style errors on this router: { error: "message", code }
const fail = (res, status, code, error, extra = {}) => res.status(status).json({ error, code, ...extra });

const emailLimiter = rateLimit({ name: "email", windowMs: 15 * 60_000, max: 6, key: (req) => req.userId, legacy: true });
const verifyLimiter = rateLimit({ name: "email_verify", windowMs: 15 * 60_000, max: 15, key: (req) => req.userId, legacy: true });

async function loadPreferences(db, userId) {
  const r = await db.query(`SELECT * FROM notification_preferences WHERE user_id = $1`, [userId]);
  return r.rows[0] || null;
}

function serializePreferences(p) {
  const cfg = emailConfig();
  const verified = Boolean(p?.email_address && p?.email_verified_at);
  return {
    in_app_enabled: p ? p.in_app_enabled : true,
    email_enabled: Boolean(p?.email_enabled) && verified,
    email_recovery_enabled: p ? p.email_recovery_enabled !== false : true,
    email: {
      address: p?.email_address || null,
      verified,
      verified_at: p?.email_verified_at ? new Date(p.email_verified_at).toISOString() : null,
      verification_pending: Boolean(p?.email_address && !p?.email_verified_at && p?.email_verification_hash),
      verification_expires_at: p?.email_verification_expires_at && !verified ? new Date(p.email_verification_expires_at).toISOString() : null,
    },
    // Distinct states: provider configured -> recipient verified -> enabled -> (per message)
    // queued -> provider accepted. Actual inbox receipt is not observable by the server.
    email_status: {
      provider_configured: cfg.configured,
      provider: cfg.configured ? cfg.provider : null,
      delivery_mode: cfg.configured ? (cfg.provider === "fake" ? "simulation" : "live") : "disabled",
      worker_enabled: cfg.configured && process.env.EMAIL_WORKER_DISABLED !== "true",
      unavailable_reason: cfg.configured ? null : cfg.reason,
      recipient_verified: verified,
      enabled: Boolean(p?.email_enabled) && verified && cfg.configured,
    },
    ...(p?.updated_at && { updated_at: p.updated_at }),
    capabilities: capabilities(),
  };
}

function codeHash(userId, address, code) {
  return crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${userId}:${address}:${code}`).digest("hex");
}

function newCode() {
  // 8 characters from an unambiguous alphabet (~40 bits); attempts are capped per code.
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

async function issueVerification(db, userId, address) {
  const code = newCode();
  const hash = codeHash(userId, address, code);
  await db.query(
    `UPDATE notification_preferences
     SET email_verification_hash = $2, email_verification_expires_at = NOW() + make_interval(mins => $3::int),
         email_verification_sent_at = NOW(), email_verification_attempts = 0, updated_at = NOW()
     WHERE user_id = $1`,
    [userId, hash, CODE_TTL_MINUTES]
  );
  const { subject, text } = verificationEmail(code, CODE_TTL_MINUTES);
  await cancelPending(db, userId, "SUPERSEDED_BY_NEW_CODE", { kinds: ["VERIFY"] });
  return enqueueAccountEmail(db, {
    userId,
    recipient: address,
    kind: "VERIFY",
    verificationHash: hash,
    deliveryKey: `u${userId}:verify:${crypto.randomUUID()}`,
    subject,
    text,
  });
}

function parseAlertId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function parseDate(value, field) {
  if (value === undefined) return { value: null };
  if (typeof value !== "string" || !value.trim()) {
    return { error: `${field} must be an ISO 8601 timestamp` };
  }
  const date = new Date(value);
  if (field === "to" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime())) {
    date.setUTCHours(23, 59, 59, 999);
  }
  return Number.isNaN(date.getTime())
    ? { error: `${field} must be an ISO 8601 timestamp` }
    : { value: date };
}

function parsePagination(query) {
  const hasPagination = query.limit !== undefined || query.offset !== undefined;
  if (!hasPagination) return { limit: null, offset: null };
  const limit = query.limit === undefined ? 100 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return { error: "limit must be an integer between 1 and 200" };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return { error: "offset must be a non-negative integer" };
  }
  return { limit, offset };
}

router.get("/unread-count", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS unread_count
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       LEFT JOIN alert_user_states s ON s.alert_id = a.id AND s.user_id = $1
       WHERE d.user_id = $1
         AND COALESCE(s.read_occurrence_count, 0) < a.occurrence_count`,
      [req.userId]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Fetch alert unread count error:", err.message);
    res.status(500).json({ error: "Could not load unread alert count" });
  }
});

router.get("/preferences", async (req, res) => {
  try {
    res.json(serializePreferences(await loadPreferences(pool, req.userId)));
  } catch (err) {
    console.error("Fetch notification preferences error:", err.message);
    res.status(500).json({ error: "Could not load notification preferences" });
  }
});

// PUT /alerts/preferences { in_app_enabled?, email_enabled?, email_recovery_enabled? }
router.put("/preferences", async (req, res) => {
  const body = req.body || {};
  const keys = Object.keys(body);
  if (!keys.length || keys.some((key) => !PREFERENCE_KEYS.has(key))) {
    return fail(res, 400, "VALIDATION_ERROR", `Only ${[...PREFERENCE_KEYS].join(", ")} can be changed here`);
  }
  for (const key of keys) {
    if (typeof body[key] !== "boolean") return fail(res, 400, "VALIDATION_ERROR", `${key} must be a boolean`);
  }
  try {
    const out = await withTransaction(pool, async (db) => {
      await db.query(`INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [req.userId]);
      const current = (await db.query(`SELECT * FROM notification_preferences WHERE user_id = $1 FOR UPDATE`, [req.userId])).rows[0];
      if (body.email_enabled === true) {
        const cfg = emailConfig();
        if (!cfg.configured) return { error: [400, "EMAIL_NOT_CONFIGURED", "Email notifications are not available on this server"] };
        if (!current.email_address || !current.email_verified_at) {
          return { error: [409, "EMAIL_NOT_VERIFIED", "Add and verify a recipient address before enabling email"] };
        }
      }
      const r = await db.query(
        `UPDATE notification_preferences
         SET in_app_enabled = COALESCE($2, in_app_enabled), email_enabled = COALESCE($3, email_enabled),
             email_recovery_enabled = COALESCE($4, email_recovery_enabled), updated_at = NOW()
         WHERE user_id = $1 RETURNING *`,
        [req.userId, body.in_app_enabled ?? null, body.email_enabled ?? null, body.email_recovery_enabled ?? null]
      );
      if (body.email_enabled === false) await cancelPending(db, req.userId, "EMAIL_DISABLED", { kinds: ALERT_KINDS });
      if (body.email_recovery_enabled === false)
        await cancelPending(db, req.userId, "RECOVERY_DISABLED", { kinds: ["WARNING_RESOLVED", "FAULT_RESET"] });
      return { row: r.rows[0] };
    });
    if (out.error) return fail(res, ...out.error);
    res.json(serializePreferences(out.row));
  } catch (err) {
    console.error("Update notification preferences error:", err.message);
    res.status(500).json({ error: "Could not save notification preferences" });
  }
});

// PUT /alerts/preferences/email { address } — set/replace the recipient; sends a confirmation code.
// Until the code is confirmed no notification goes to the address, and email is switched off.
router.put("/preferences/email", emailLimiter, async (req, res) => {
  const address = typeof req.body?.address === "string" ? req.body.address.trim().toLowerCase() : null;
  if (!isValidEmail(address)) return fail(res, 400, "VALIDATION_ERROR", "address must be a valid email address", { field: "address" });
  if (!emailConfig().configured) return fail(res, 409, "EMAIL_NOT_CONFIGURED", "Email notifications are not available on this server");
  try {
    const out = await withTransaction(pool, async (db) => {
      await db.query(`INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [req.userId]);
      const current = (await db.query(`SELECT * FROM notification_preferences WHERE user_id = $1 FOR UPDATE`, [req.userId])).rows[0];
      if (current.email_address === address && current.email_verified_at) return { unchanged: true, row: current };
      await db.query(
        `UPDATE notification_preferences
         SET email_address = $2, email_verified_at = NULL, email_enabled = FALSE, updated_at = NOW()
         WHERE user_id = $1`,
        [req.userId, address]
      );
      await cancelPending(db, req.userId, "RECIPIENT_CHANGED", { exceptRecipient: address });
      await cancelPending(db, req.userId, "RECIPIENT_CHANGED", { kinds: ALERT_KINDS });
      const outboxId = await issueVerification(db, req.userId, address);
      return { row: (await loadPreferences(db, req.userId)), outboxId };
    });
    res.status(out.unchanged ? 200 : 202).json({
      ...serializePreferences(out.row),
      ...(out.outboxId && { verification_email: { id: String(out.outboxId), status: "QUEUED" } }),
    });
  } catch (err) {
    console.error("Set email recipient error:", err.message);
    res.status(500).json({ error: "Could not save the email address" });
  }
});

// POST /alerts/preferences/email/resend — new code for the pending (unverified) address.
router.post("/preferences/email/resend", emailLimiter, async (req, res) => {
  if (!emailConfig().configured) return fail(res, 409, "EMAIL_NOT_CONFIGURED", "Email notifications are not available on this server");
  try {
    const out = await withTransaction(pool, async (db) => {
      const p = (await db.query(`SELECT * FROM notification_preferences WHERE user_id = $1 FOR UPDATE`, [req.userId])).rows[0];
      if (!p?.email_address) return { error: [409, "NO_RECIPIENT", "No email address has been added"] };
      if (p.email_verified_at) return { error: [409, "ALREADY_VERIFIED", "This address is already verified"] };
      if (p.email_verification_sent_at && Date.now() - new Date(p.email_verification_sent_at).getTime() < RESEND_MIN_SECONDS * 1000) {
        return { error: [429, "RESEND_TOO_SOON", `Wait ${RESEND_MIN_SECONDS} seconds between codes`] };
      }
      const outboxId = await issueVerification(db, req.userId, p.email_address);
      return { row: await loadPreferences(db, req.userId), outboxId };
    });
    if (out.error) return fail(res, ...out.error);
    res.status(202).json({ ...serializePreferences(out.row), verification_email: { id: String(out.outboxId), status: "QUEUED" } });
  } catch (err) {
    console.error("Resend verification error:", err.message);
    res.status(500).json({ error: "Could not resend the code" });
  }
});

// POST /alerts/preferences/email/verify { code }
router.post("/preferences/email/verify", verifyLimiter, async (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
  if (!/^[A-Z0-9]{8}$/.test(code)) return fail(res, 400, "VALIDATION_ERROR", "code must be the 8-character code from the email", { field: "code" });
  try {
    const out = await withTransaction(pool, async (db) => {
      const p = (await db.query(`SELECT * FROM notification_preferences WHERE user_id = $1 FOR UPDATE`, [req.userId])).rows[0];
      if (!p?.email_address || p.email_verified_at || !p.email_verification_hash) {
        return { error: [409, "NO_PENDING_VERIFICATION", "There is no address waiting for verification"] };
      }
      if (p.email_verification_attempts >= CODE_MAX_ATTEMPTS) {
        return { error: [409, "CODE_LOCKED", "Too many wrong codes; request a new one"] };
      }
      if (new Date(p.email_verification_expires_at).getTime() < Date.now()) {
        return { error: [409, "CODE_EXPIRED", "The code has expired; request a new one"] };
      }
      const expected = Buffer.from(p.email_verification_hash, "hex");
      const actual = Buffer.from(codeHash(req.userId, p.email_address, code), "hex");
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
        await db.query(
          `UPDATE notification_preferences SET email_verification_attempts = email_verification_attempts + 1 WHERE user_id = $1`,
          [req.userId]
        );
        return { commitThenError: [400, "INVALID_CODE", "That code is not correct", { attempts_left: CODE_MAX_ATTEMPTS - p.email_verification_attempts - 1 }] };
      }
      const r = await db.query(
        `UPDATE notification_preferences
         SET email_verified_at = NOW(), email_verification_hash = NULL, email_verification_expires_at = NULL,
             email_verification_attempts = 0, updated_at = NOW()
         WHERE user_id = $1 RETURNING *`,
        [req.userId]
      );
      return { row: r.rows[0] };
    });
    if (out.error) return fail(res, ...out.error);
    if (out.commitThenError) {
      const [status, code2, msg, extra] = out.commitThenError;
      return fail(res, status, code2, msg, extra);
    }
    res.json(serializePreferences(out.row));
  } catch (err) {
    console.error("Verify email error:", err.message);
    res.status(500).json({ error: "Could not verify the code" });
  }
});

// DELETE /alerts/preferences/email — remove the recipient; email off; pending mail cancelled.
router.delete("/preferences/email", async (req, res) => {
  try {
    const row = await withTransaction(pool, async (db) => {
      await db.query(`INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [req.userId]);
      await cancelPending(db, req.userId, "RECIPIENT_CHANGED");
      const r = await db.query(
        `UPDATE notification_preferences
         SET email_address = NULL, email_verified_at = NULL, email_enabled = FALSE, email_verification_hash = NULL,
             email_verification_expires_at = NULL, email_verification_attempts = 0, updated_at = NOW()
         WHERE user_id = $1 RETURNING *`,
        [req.userId]
      );
      return r.rows[0];
    });
    res.json(serializePreferences(row));
  } catch (err) {
    console.error("Remove email recipient error:", err.message);
    res.status(500).json({ error: "Could not remove the email address" });
  }
});

// POST /alerts/preferences/email/test — queue a test message to the VERIFIED address.
// 202 means queued, not delivered; poll GET /alerts/email-deliveries for provider acceptance.
router.post("/preferences/email/test", emailLimiter, async (req, res) => {
  if (!emailConfig().configured) return fail(res, 409, "EMAIL_NOT_CONFIGURED", "Email notifications are not available on this server");
  try {
    const out = await withTransaction(pool, async (db) => {
      const p = await loadPreferences(db, req.userId);
      if (!p?.email_address || !p.email_verified_at) return { error: [409, "EMAIL_NOT_VERIFIED", "Verify a recipient address first"] };
      const { subject, text } = testEmail();
      const id = await enqueueAccountEmail(db, {
        userId: req.userId,
        recipient: p.email_address,
        kind: "TEST",
        deliveryKey: `u${req.userId}:test:${crypto.randomUUID()}`,
        subject,
        text,
      });
      return { id, recipient: p.email_address };
    });
    if (out.error) return fail(res, ...out.error);
    res.status(202).json({ id: String(out.id), status: "QUEUED", recipient: maskEmail(out.recipient) });
  } catch (err) {
    console.error("Queue test email error:", err.message);
    res.status(500).json({ error: "Could not queue the test email" });
  }
});

// GET /alerts/email-deliveries?limit=20 — this account's outbox (no message bodies).
router.get("/email-deliveries", async (req, res) => {
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(res, 400, "VALIDATION_ERROR", "limit must be 1-100");
  try {
    const r = await pool.query(
      `SELECT * FROM email_outbox WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [req.userId, limit]
    );
    res.json({ deliveries: r.rows.map(serializeDelivery) });
  } catch (err) {
    console.error("List email deliveries error:", err.message);
    res.status(500).json({ error: "Could not load email deliveries" });
  }
});

router.put("/read-all", async (req, res) => {
  try {
    const result = await pool.query(
      `INSERT INTO alert_user_states
         (user_id, alert_id, read_occurrence_count, read_at)
       SELECT $1, a.id, a.occurrence_count, NOW()
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       WHERE d.user_id = $1
       ON CONFLICT (user_id, alert_id) DO UPDATE
       SET read_occurrence_count = EXCLUDED.read_occurrence_count, read_at = NOW()
       RETURNING alert_id`,
      [req.userId]
    );
    res.json({ updated: result.rowCount });
  } catch (err) {
    console.error("Mark all alerts read error:", err.message);
    res.status(500).json({ error: "Could not mark alerts as read" });
  }
});

router.put("/:id/read", async (req, res) => {
  const alertId = parseAlertId(req.params.id);
  if (!alertId) return res.status(400).json({ error: "Invalid alert id" });
  try {
    const result = await pool.query(
      `INSERT INTO alert_user_states (user_id, alert_id, read_occurrence_count, read_at)
       SELECT $2, a.id, a.occurrence_count, NOW()
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       WHERE a.id = $1 AND d.user_id = $2
       ON CONFLICT (user_id, alert_id) DO UPDATE
       SET read_occurrence_count = EXCLUDED.read_occurrence_count, read_at = NOW()
       RETURNING alert_id, read_occurrence_count, read_at`,
      [alertId, req.userId]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Alert not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Mark alert read error:", err.message);
    res.status(500).json({ error: "Could not mark alert as read" });
  }
});

router.put("/:id/acknowledge", async (req, res) => {
  const alertId = parseAlertId(req.params.id);
  if (!alertId) return res.status(400).json({ error: "Invalid alert id" });
  try {
    const result = await pool.query(
      `INSERT INTO alert_user_states (user_id, alert_id, acknowledged_occurrence_count, acknowledged_at)
       SELECT $2, a.id, a.occurrence_count, NOW()
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       WHERE a.id = $1 AND d.user_id = $2
       ON CONFLICT (user_id, alert_id) DO UPDATE
       SET acknowledged_occurrence_count = EXCLUDED.acknowledged_occurrence_count,
           acknowledged_at = NOW()
       RETURNING alert_id, acknowledged_occurrence_count, acknowledged_at`,
      [alertId, req.userId]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Alert not found" });
    res.json(result.rows[0]);
  } catch (err) {
    console.error("Acknowledge alert error:", err.message);
    res.status(500).json({ error: "Could not acknowledge alert" });
  }
});

router.get("/", async (req, res) => {
  const status = req.query.status === undefined ? "active" : req.query.status;
  if (!["active", "resolved", "all"].includes(status)) {
    return res.status(400).json({ error: "status must be active, resolved, or all" });
  }
  if (
    req.query.severity !== undefined &&
    !SEVERITIES.has(req.query.severity)
  ) {
    return res.status(400).json({ error: "severity must be Low, Medium, or High" });
  }
  const pagination = parsePagination(req.query);
  if (pagination.error) return res.status(400).json({ error: pagination.error });
  const from = parseDate(req.query.from, "from");
  const to = parseDate(req.query.to, "to");
  if (from.error) return res.status(400).json({ error: from.error });
  if (to.error) return res.status(400).json({ error: to.error });
  if (from.value && to.value && from.value > to.value) {
    return res.status(400).json({ error: "from must be before to" });
  }

  try {
    const params = [req.userId];
    const filters = ["d.user_id = $1"];
    if (req.query.device_id) {
      params.push(req.query.device_id);
      filters.push(`a.device_id = $${params.length}`);
    }
    if (req.query.breaker_id) {
      params.push(req.query.breaker_id);
      filters.push(`a.breaker_id = $${params.length}`);
    }
    if (status !== "all") {
      params.push(status === "resolved");
      filters.push(`a.resolved = $${params.length}`);
    }
    if (req.query.severity !== undefined) {
      params.push(req.query.severity);
      filters.push(`a.severity = $${params.length}`);
    }
    if (from.value) {
      params.push(from.value);
      filters.push(`COALESCE(a.last_occurrence_at, a.created_at) >= $${params.length}`);
    }
    if (to.value) {
      params.push(to.value);
      filters.push(`COALESCE(a.last_occurrence_at, a.created_at) <= $${params.length}`);
    }
    let paginationSql = "";
    if (pagination.limit !== null) {
      params.push(pagination.limit, pagination.offset);
      paginationSql = `LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }
    const result = await pool.query(
      `SELECT a.*, d.nickname, b.name AS breaker_name,
              COALESCE(s.read_occurrence_count, 0) >= a.occurrence_count AS is_read,
              COALESCE(s.acknowledged_occurrence_count, 0) >= a.occurrence_count AS is_acknowledged,
              s.read_at, s.acknowledged_at
       FROM alerts a
       JOIN devices d ON d.device_id = a.device_id
       LEFT JOIN breakers b ON b.breaker_id = a.breaker_id
       LEFT JOIN alert_user_states s ON s.alert_id = a.id AND s.user_id = $1
       WHERE ${filters.join(" AND ")}
       ORDER BY COALESCE(a.last_occurrence_at, a.created_at) DESC, a.id DESC
       ${paginationSql}`,
      params
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Fetch alerts error:", err.message);
    res.status(500).json({ error: "Could not load alerts" });
  }
});

module.exports = router;
