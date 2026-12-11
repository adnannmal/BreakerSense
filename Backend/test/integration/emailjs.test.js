// Real API/outbox/worker + mocked EmailJS HTTP. Never contacts EmailJS or Railway.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");
const { createSender } = require("../../services/email/senders");
const { EmailWorker } = require("../../services/email/worker");
let h, owner, worker, key;
const calls = [], statuses = [];
before(async () => {
  h = await startHarness({ env: { EMAIL_PROVIDER: "emailjs", EMAILJS_SERVICE_ID: "service_mock", EMAILJS_TEMPLATE_ID: "template_mock", EMAILJS_PUBLIC_KEY: "public_mock",
    EMAILJS_PRIVATE_KEY: "private_mock", EMAIL_WORKER_DISABLED: "false", EMAIL_FROM: "", RATE_LIMIT_EMAIL_MAX: "1000", PG_POOL_MAX: "1" } });
  const sender = createSender(process.env, { fetch: async (_url, init) => {
    calls.push(JSON.parse(init.body)); return new Response("mock provider body", { status: statuses.shift() || 200 });
  } });
  worker = new EmailWorker({ pool: h.pool, sender, log: { log() {}, error() {} } });
  owner = await h.registerUser("emailjs-owner@example.test");
  key = await h.addDevice(owner.token, "emailjs-local");
});
after(async () => { if (h) await h.close(); });
const request = (method, url, body) => h.request(method, url, { token: owner.token, body });
const rows = async () => (await request("GET", "/alerts/email-deliveries")).body.deliveries;

test("EmailJS provider is exposed as live transport, without exposing account credentials", async () => {
  const preferences = (await request("GET", "/alerts/preferences")).body;
  assert.equal(preferences.email_status.provider, "emailjs");
  assert.equal(preferences.email_status.delivery_mode, "live");
  assert.equal(preferences.email_status.worker_enabled, true);
  assert.doesNotMatch(JSON.stringify(preferences), /public_mock|private_mock|service_mock|template_mock/);
});

test("recipient verification and test mail pass through the durable worker and EmailJS template mapping", async () => {
  assert.equal((await request("PUT", "/alerts/preferences/email", { address: "recipient@example.test" })).status, 202);
  assert.equal((await worker.runOnce()).sent, 1);
  const params = calls.at(-1).template_params;
  assert.equal(params.to_email, "recipient@example.test");
  const code = params.message.match(/Confirmation code: ([A-Z0-9]{8})/)[1];
  assert.equal((await request("POST", "/alerts/preferences/email/verify", { code })).status, 200);
  assert.equal((await request("PUT", "/alerts/preferences", { email_enabled: true, email_recovery_enabled: true })).status, 200);
  assert.equal((await request("POST", "/alerts/preferences/email/test")).status, 202);
  assert.equal((await worker.runOnce()).sent, 1);
  const sent = (await rows()).find(row => row.kind === "TEST");
  assert.equal(sent.provider, "emailjs");
  assert.equal(sent.status, "SENT");
  assert.equal(sent.provider_message_id, null);
  assert.ok(calls.every(call => call.template_params.notification_id));
});

test("EmailJS throttling retries in the queue while telemetry remains available", async () => {
  const queued = await request("POST", "/alerts/preferences/email/test");
  statuses.push(429);
  assert.equal((await worker.runOnce()).retried, 1);
  const pending = (await rows()).find(row => row.id === queued.body.id);
  assert.equal(pending.status, "PENDING");
  assert.match(pending.last_error, /HTTP_429/);
  const reading = await h.telemetry(key, { controller_id: "emailjs-local", firmware_version: "pzem-v1-dual-demo-8", sequence: 1, recorded_at: new Date().toISOString(),
    channels: [{ channel_index: 1, voltage_v: 120, current_a: 0, power_w: 0, sensor_ok: true, reported_output_state: "OFF" }] });
  assert.equal(reading.body.channels[0].result, "STORED");
  const reference = calls.at(-1).template_params.notification_id;
  await h.q("UPDATE email_outbox SET next_attempt_at=NOW() WHERE id=$1", [queued.body.id]);
  assert.equal((await worker.runOnce()).sent, 1);
  assert.equal(calls.at(-1).template_params.notification_id, reference, "stable trace reference, not a promise of provider deduplication");
});

test("synthetic fault and local-reset reports use the same template, preserving trip/ack/reset semantics", async () => {
  for (const [id, event_type] of [["emailjs-trip", "FAULT_TRIPPED"], ["emailjs-reset", "FAULT_RESET"]]) {
    const trip = event_type === "FAULT_TRIPPED";
    const response = await h.request("POST", "/api/device/v1/events", { apiKey: key, body: { controller_id: "emailjs-local", events: [{
      event_id: id, channel_index: 1, event_type, occurred_at: new Date().toISOString(), boot_id: "mock-boot", uptime_ms: trip ? 1000 : 2000,
      reported_output_state: "OFF", latched: trip, ...(trip && { fault_code: "OVER_POWER", measured: { power_w: 40 }, limit: { power_w: 20 } }),
    }] } });
    assert.equal(response.body.results[0].result, "ACCEPTED");
    assert.equal((await worker.runOnce()).sent, 1);
    assert.equal(calls.at(-1).template_id, "template_mock");
    const row = (await rows()).find(row => row.kind === event_type);
    assert.equal(row.status, "SENT");
    assert.equal(row.provider, "emailjs");
  }
});

test("permanent provider rejection and removed recipients remain visible without sending cancelled mail", async () => {
  const rejected = await request("POST", "/alerts/preferences/email/test");
  statuses.push(422);
  assert.equal((await worker.runOnce()).failed, 1);
  assert.equal((await rows()).find(row => row.id === rejected.body.id).status, "FAILED");
  const cancelled = await request("POST", "/alerts/preferences/email/test");
  const before = calls.length;
  await request("DELETE", "/alerts/preferences/email");
  await worker.runOnce();
  assert.equal(calls.length, before);
  assert.equal((await rows()).find(row => row.id === cancelled.body.id).status, "CANCELLED");
});
