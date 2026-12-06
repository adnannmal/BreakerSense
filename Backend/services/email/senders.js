// Email sender adapters. All share one interface:
//
//   sender.name                      provider name stored on outbox rows
//   await sender.send({ to, from, subject, text, idempotencyKey, signal })
//     -> { providerMessageId }       the provider ACCEPTED the message (not proof of inbox receipt)
//     throws EmailSendError          { permanent: boolean, code }
//
// EMAIL_PROVIDER selects the adapter:
//   disabled (default)  email is unavailable; nothing is sent; the API reports email: false
//   fake                in-memory only (local runs and tests). Never contacts the network.
//   resend              Resend HTTP API (https://resend.com). Needs RESEND_API_KEY and EMAIL_FROM.
//                       Chosen only as a fetch-based example with idempotency-key support;
//                       NOT yet verified against a live account. Swap for the provider the team
//                       approves (same interface).
//
// Credentials come only from environment variables and are never logged or stored.

class EmailSendError extends Error {
  constructor(message, { permanent = false, code = "SEND_FAILED" } = {}) {
    super(message);
    this.permanent = permanent;
    this.code = code;
  }
}

const EMAIL_RE = /^[^\s@<>(),;:"\[\]\\]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function isValidEmail(value) {
  return typeof value === "string" && value.length <= 254 && EMAIL_RE.test(value);
}

function emailConfig(env = process.env) {
  const provider = String(env.EMAIL_PROVIDER || "disabled").trim().toLowerCase();
  const from = env.EMAIL_FROM || null;
  if (provider === "disabled") return { provider, configured: false, reason: "EMAIL_PROVIDER_DISABLED", from };
  if (provider === "fake") return { provider, configured: true, reason: null, from: from || "BreakerSense <alerts@example.invalid>" };
  if (provider === "resend") {
    if (!env.RESEND_API_KEY) return { provider, configured: false, reason: "RESEND_API_KEY_MISSING", from };
    if (!from) return { provider, configured: false, reason: "EMAIL_FROM_MISSING", from };
    return { provider, configured: true, reason: null, from };
  }
  return { provider, configured: false, reason: "EMAIL_PROVIDER_UNKNOWN", from };
}

// In-memory sender. `script` lets tests force failures: an array of
// "ok" | "transient" | "permanent" | "hang" consumed one per send (then "ok").
class FakeSender {
  constructor({ script = [], log = null } = {}) {
    this.name = "fake";
    this.sent = [];
    this.attempts = 0;
    this.script = [...script];
    this.log = log; // local runs only (EMAIL_FAKE_LOG=true): prints messages to the console
  }

  async send({ to, from, subject, text, idempotencyKey, signal }) {
    this.attempts++;
    const step = this.script.shift() || "ok";
    if (step === "hang") {
      await new Promise((resolve, reject) => {
        if (signal) signal.addEventListener("abort", () => reject(new EmailSendError("timed out", { code: "TIMEOUT" })), { once: true });
      });
    }
    if (step === "transient") throw new EmailSendError("provider temporarily unavailable", { code: "PROVIDER_5XX" });
    if (step === "permanent") throw new EmailSendError("recipient rejected", { permanent: true, code: "PROVIDER_REJECTED" });
    const providerMessageId = `fake-${this.sent.length + 1}`;
    this.sent.push({ to, from, subject, text, idempotencyKey, providerMessageId });
    if (this.log) this.log.log(`
----- FAKE EMAIL (not sent) to ${to} -----
Subject: ${subject}

${text}
-----`);
    return { providerMessageId };
  }
}

class ResendSender {
  constructor({ apiKey, fetchImpl = globalThis.fetch, baseUrl = "https://api.resend.com" }) {
    this.name = "resend";
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
  }

  async send({ to, from, subject, text, idempotencyKey, signal }) {
    let res;
    try {
      res = await this.fetch(`${this.baseUrl}/emails`, {
        method: "POST",
        signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          ...(idempotencyKey && { "Idempotency-Key": idempotencyKey.slice(0, 256) }),
        },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
    } catch (err) {
      // Network error / abort: the provider MAY have accepted it. Retried with the same idempotency key.
      throw new EmailSendError(err.name === "AbortError" ? "request timed out" : "network error", { code: err.name === "AbortError" ? "TIMEOUT" : "NETWORK" });
    }
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      return { providerMessageId: typeof body.id === "string" ? body.id : null };
    }
    const transient = res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500;
    throw new EmailSendError(`provider responded ${res.status}`, { permanent: !transient, code: `HTTP_${res.status}` });
  }
}

function createSender(env = process.env, overrides = {}) {
  const cfg = emailConfig(env);
  if (!cfg.configured) return null;
  if (cfg.provider === "fake") return overrides.fake || new FakeSender({ log: env.EMAIL_FAKE_LOG === "true" ? console : null });
  if (cfg.provider === "resend") return new ResendSender({ apiKey: env.RESEND_API_KEY, fetchImpl: overrides.fetch });
  return null;
}

module.exports = { EmailSendError, FakeSender, ResendSender, createSender, emailConfig, isValidEmail };
