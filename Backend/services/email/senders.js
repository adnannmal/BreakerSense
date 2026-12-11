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
//   emailjs             EmailJS REST API; connected mail service + one notification template.
//   resend              Resend HTTP API (https://resend.com). Needs RESEND_API_KEY and EMAIL_FROM.
//                       Chosen only as a fetch-based example with idempotency-key support;
//                       NOT yet verified against a live account. Swap for the provider the team
//                       approves (same interface).
//
// Credentials come only from environment variables and are never logged or stored.

const { setTimeout: delay } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");
const { renderEmail } = require("./design");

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
  if (provider === "emailjs") {
    // This backend uses EmailJS's Server-side mode: require private-key authentication.
    for (const name of ["EMAILJS_SERVICE_ID", "EMAILJS_TEMPLATE_ID", "EMAILJS_PUBLIC_KEY", "EMAILJS_PRIVATE_KEY"]) {
      if (!String(env[name] || "").trim()) return { provider, configured: false, reason: `${name}_MISSING`, from };
    }
    // EmailJS sends from the account connected to the service. EMAIL_FROM does not override it.
    return { provider, configured: true, reason: null, from };
  }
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
    this.sent.push({ to, from, subject, text, html: renderEmail({subject,text,notificationId:idempotencyKey}), idempotencyKey, providerMessageId });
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
        body: JSON.stringify({ from, to: [to], subject, text, html: renderEmail({subject,text,notificationId:idempotencyKey}) }),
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

function timeoutError() {
  return new EmailSendError("request timed out", { code: "TIMEOUT" });
}

// Reject promptly if a queued request is aborted. The queue slot stays reserved until its
// predecessor finishes, and checks the signal again before starting any HTTP request.
function waitOrAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(timeoutError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(timeoutError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

class EmailJsRateGate {
  constructor({ now = () => performance.now(), wait = (ms, signal) => delay(ms, undefined, { signal }) } = {}) {
    this.now = now;
    this.wait = wait;
    this.nextStart = 0;
    this.tail = Promise.resolve();
  }

  run(signal, action) {
    const work = this.tail.then(async () => {
      if (signal?.aborted) throw timeoutError();
      // EmailJS permits one request per second. Leave a small margin between starts.
      while (this.now() < this.nextStart) {
        await this.wait(this.nextStart - this.now(), signal);
        if (signal?.aborted) throw timeoutError();
      }
      if (signal?.aborted) throw timeoutError();
      this.nextStart = this.now() + 1100;
      return action();
    });
    this.tail = work.catch(() => {}); // A failed/aborted send must not poison the queue.
    return waitOrAbort(work, signal);
  }
}

// One gate per EmailJS account in this Node process, shared across services/sender instances.
// Multiple server processes still rely on EmailJS's 429 response + the durable worker retry.
const emailJsGates = new Map();
function emailJsGate(publicKey) {
  if (!emailJsGates.has(publicKey)) emailJsGates.set(publicKey, new EmailJsRateGate());
  return emailJsGates.get(publicKey);
}

class EmailJsSender {
  constructor({ serviceId, templateId, publicKey, privateKey, fetchImpl = globalThis.fetch, gate }) {
    this.name = "emailjs";
    this.serviceId = String(serviceId || "").trim();
    this.templateId = String(templateId || "").trim();
    this.publicKey = String(publicKey || "").trim();
    this.privateKey = String(privateKey || "").trim();
    this.fetch = fetchImpl;
    this.gate = gate || emailJsGate(this.publicKey);
  }

  async send({ to, subject, text, idempotencyKey, signal }) {
    try {
      return await this.gate.run(signal, async () => {
        const response = await this.fetch("https://api.emailjs.com/api/v1.0/email/send", {
          method: "POST", redirect: "error", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service_id: this.serviceId, template_id: this.templateId, user_id: this.publicKey,
            ...(this.privateKey && { accessToken: this.privateKey }),
            template_params: { to_email: to, subject, message: text, message_html: renderEmail({subject,text,notificationId:idempotencyKey}), notification_id: idempotencyKey || "" },
          }),
        });
        // EmailJS returns plain text "OK", with no provider message ID. Do not invent one.
        // notification_id is for tracing; EmailJS does NOT promise idempotent sends.
        const status = response.status;
        try { await response.body?.cancel(); } catch { /* Do not log a provider body. */ }
        if (status === 200) return { providerMessageId: null };
        const transient = status === 408 || status === 429 || status >= 500;
        throw new EmailSendError(`provider responded ${status}`, { permanent: !transient, code: `HTTP_${status}` });
      });
    } catch (err) {
      if (err instanceof EmailSendError) throw err;
      throw new EmailSendError(err?.name === "AbortError" || signal?.aborted ? "request timed out" : "network error", {
        code: err?.name === "AbortError" || signal?.aborted ? "TIMEOUT" : "NETWORK",
      });
    }
  }
}

function createSender(env = process.env, overrides = {}) {
  const cfg = emailConfig(env);
  if (!cfg.configured) return null;
  if (cfg.provider === "fake") return overrides.fake || new FakeSender({ log: env.EMAIL_FAKE_LOG === "true" ? console : null });
  if (cfg.provider === "emailjs") return new EmailJsSender({
    serviceId: env.EMAILJS_SERVICE_ID, templateId: env.EMAILJS_TEMPLATE_ID,
    publicKey: env.EMAILJS_PUBLIC_KEY, privateKey: env.EMAILJS_PRIVATE_KEY, fetchImpl: overrides.fetch,
  });
  if (cfg.provider === "resend") return new ResendSender({ apiKey: env.RESEND_API_KEY, fetchImpl: overrides.fetch });
  return null;
}

module.exports = { EmailSendError, FakeSender, ResendSender, EmailJsSender, EmailJsRateGate, createSender, emailConfig, isValidEmail };
