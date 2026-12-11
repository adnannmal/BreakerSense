const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EmailJsSender, EmailJsRateGate, createSender, emailConfig } = require("../services/email/senders");
const { renderEmail } = require("../services/email/design");
const settings = { EMAIL_PROVIDER: "emailjs", EMAILJS_SERVICE_ID: "service_test", EMAILJS_TEMPLATE_ID: "template_test", EMAILJS_PUBLIC_KEY: "public_test", EMAILJS_PRIVATE_KEY: "private_test" };
const payload = { to: "recipient@example.test", from: "ignored@example.test", subject: "Fault <test>", text: "A & B\nLine 2", idempotencyKey: "delivery-123" };
const immediate = { run: (_signal, action) => action() };
const sender = fetchImpl => new EmailJsSender({ serviceId: "service_test", templateId: "template_test", publicKey: "public_test", gate: immediate, fetchImpl });

test("EmailJS configuration requires all IDs/key, but not EMAIL_FROM; safe default remains disabled", () => {
  assert.equal(emailConfig({}).configured, false);
  assert.equal(emailConfig({}).reason, "EMAIL_PROVIDER_DISABLED");
  assert.equal(createSender({ EMAIL_PROVIDER: "emailjs" }), null);
  for (const name of ["EMAILJS_SERVICE_ID", "EMAILJS_TEMPLATE_ID", "EMAILJS_PUBLIC_KEY", "EMAILJS_PRIVATE_KEY"]) {
    assert.equal(emailConfig({ ...settings, [name]: "  " }).reason, `${name}_MISSING`);
  }
  assert.equal(emailConfig(settings).configured, true);
  assert.equal(emailConfig(settings).from, null);
  assert.equal(createSender(settings).name, "emailjs");
});

test("EmailJS REST mapping uses the connected service and literal template parameters; OK is acceptance without a fabricated ID", async () => {
  let call;
  const controller = new AbortController();
  const s = new EmailJsSender({ serviceId: " service_test ", templateId: "template_test", publicKey: "public_test", privateKey: "private_test", gate: immediate,
    fetchImpl: async (url, init) => { call = { url, init }; return new Response("OK", { status: 200 }); } });
  assert.deepEqual(await s.send({ ...payload, signal: controller.signal }), { providerMessageId: null });
  assert.equal(call.url, "https://api.emailjs.com/api/v1.0/email/send");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.redirect, "error");
  assert.equal(call.init.signal, controller.signal);
  assert.deepEqual(JSON.parse(call.init.body), { service_id: "service_test", template_id: "template_test", user_id: "public_test", accessToken: "private_test",
    template_params: { to_email: payload.to, subject: payload.subject, message: payload.text, message_html: renderEmail({...payload, notificationId:payload.idempotencyKey}), notification_id: payload.idempotencyKey } });
  assert.equal(call.init.headers["Idempotency-Key"], undefined, "EmailJS does not implement the Resend idempotency contract");
});

test("EmailJS omits an unused private key; payload cannot override sender identity", async () => {
  let body;
  await sender(async (_url, init) => { body = JSON.parse(init.body); return new Response("OK"); }).send(payload);
  assert.equal(Object.hasOwn(body, "accessToken"), false);
  assert.equal(Object.hasOwn(body.template_params, "from_email"), false);
});

for (const status of [408, 429, 500, 503]) test(`EmailJS HTTP ${status} is retryable and provider text is not exposed`, async () => {
  await assert.rejects(sender(async () => new Response("private_test recipient@example.test", { status })).send(payload), e =>
    e.code === `HTTP_${status}` && !e.permanent && !e.message.includes("private_test") && !e.message.includes("@"));
});
for (const status of [400, 401, 403, 404, 422]) test(`EmailJS HTTP ${status} fails permanently`, async () => {
  await assert.rejects(sender(async () => new Response("rejected", { status })).send(payload), e => e.permanent && e.code === `HTTP_${status}`);
});

test("EmailJS network/abort errors are sanitized; arbitrary provider messages cannot escape", async () => {
  await assert.rejects(sender(async () => { throw new Error("private_test recipient@example.test"); }).send(payload), e => e.code === "NETWORK" && e.message === "network error");
  await assert.rejects(sender(async () => { throw Object.assign(new Error("private"), { name: "AbortError" }); }).send(payload), e => e.code === "TIMEOUT");
});

test("all sender instances using one public key share the account rate gate", () => {
  const a = createSender(settings), b = createSender({ ...settings, EMAILJS_SERVICE_ID: "another_service" });
  assert.equal(a.gate, b.gate);
  assert.notEqual(a.gate, createSender({ ...settings, EMAILJS_PUBLIC_KEY: "another_account" }).gate);
});

test("rate gate serializes concurrent requests 1100 ms apart and survives a rejected send", async () => {
  let now = 0;
  const starts = [], waits = [];
  const gate = new EmailJsRateGate({ now: () => now, wait: async ms => { waits.push(ms); now += ms; } });
  const results = await Promise.allSettled([0, 1, 2].map(i => gate.run(undefined, () => {
    starts.push(now); if (i === 1) throw new Error("provider down"); return i;
  })));
  assert.deepEqual(starts, [0, 1100, 2200]);
  assert.deepEqual(waits, [1100, 1100]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected", "fulfilled"]);
});

test("aborted queued sends reject promptly and can never send after their worker timeout", async () => {
  let release;
  const controller = new AbortController();
  let now = 0, called = false;
  const gate = new EmailJsRateGate({ now: () => now, wait: async ms => { now += ms; } });
  const first = gate.run(undefined, () => new Promise(resolve => { release = resolve; }));
  await Promise.resolve();
  const second = gate.run(controller.signal, () => { called = true; });
  controller.abort();
  await assert.rejects(second, e => e.code === "TIMEOUT");
  assert.equal(called, false);
  release(); await first;
  await gate.run(undefined, () => {});
  assert.equal(called, false);
});

test("abort during pacing cancels the delayed request and leaves the queue usable", async () => {
  const gate = new EmailJsRateGate();
  await gate.run(undefined, () => {});
  const controller = new AbortController();
  let called = false;
  const queued = gate.run(controller.signal, () => { called = true; });
  await Promise.resolve(); controller.abort();
  await assert.rejects(queued, e => e.code === "TIMEOUT");
  assert.equal(called, false);
  // Finish by advancing the gate's test clock, rather than slowing the test down.
  gate.now = () => Infinity;
  await gate.run(undefined, () => {});
});
