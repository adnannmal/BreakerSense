const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { startHarness } = require("../../test-support/harness");
const { FakeSender } = require("../../services/email/senders");
const { EmailWorker } = require("../../services/email/worker");
let h, client, sender, worker, key, sequence = 1, ui;
before(async () => {
  h = await startHarness({ env: { EMAIL_PROVIDER: "fake", RATE_LIMIT_EMAIL_MAX: "1000", EMAIL_WORKER_DISABLED: "false" } });
  sender = new FakeSender();
  worker = new EmailWorker({ pool: h.pool, sender, from: "local@example.invalid", log: { log() {}, error() {} } });
  const owner = await h.registerUser();
  const frontend = path.resolve(__dirname, "../../../Frontend/src");
  const { createApiClient } = await import(pathToFileURL(path.join(frontend, "api.js")));
  ui = await import(pathToFileURL(path.join(frontend, "utils/systemStatus.js")));
  client = createApiClient({ baseUrl: h.base, getToken: () => owner.token });
  key = await h.addDevice(owner.token, "presentation");
  await h.addBreaker(owner.token, "presentation", "presentation-ch2", 2);
});
after(async () => { if (h) await h.close(); });
const heartbeat = () => h.telemetry(key, { controller_id: "presentation", sequence: sequence++, firmware_version: "pzem-v1-dual-demo-8", recorded_at: new Date().toISOString(),
  channels: [1,2].map(channel_index => ({ channel_index, voltage_v: 120, current_a: 0, power_w: 0, sensor_ok: true, reported_output_state: "OFF" })) });
const event = (id, type) => h.request("POST", "/api/device/v1/events", { apiKey: key, body: { controller_id: "presentation", events: [{
  event_id: id, channel_index: 2, event_type: type, occurred_at: new Date().toISOString(), boot_id: "local", uptime_ms: sequence++ * 3000,
  reported_output_state: "OFF", latched: type === "FAULT_TRIPPED", ...(type === "FAULT_TRIPPED" && { fault_code: "OVER_POWER", measured: { power_w: 40 }, limit: { power_w: 20 } }),
}] } });

test("frontend email API verifies a recipient, preserves in-app preference, and labels fake delivery honestly", async () => {
  const prefs = await client.getNotificationPreferences();
  assert.equal(prefs.email_status.delivery_mode, "simulation");
  assert.equal(prefs.email_status.worker_enabled, true);
  await assert.rejects(client.updateNotificationPreferences({ email_enabled: true }), e => e.code === "EMAIL_NOT_VERIFIED" && e.status === 409);
  const queued = await client.setEmailRecipient("demo@example.test");
  assert.equal(queued.verification_email.status, "QUEUED");
  await worker.runOnce();
  const code = sender.sent.at(-1).text.match(/Confirmation code: ([A-Z0-9]{8})/)[1];
  assert.equal((await client.verifyEmailRecipient(code)).email.verified, true);
  const saved = await client.updateNotificationPreferences({ email_enabled: true, email_recovery_enabled: true });
  assert.equal(saved.in_app_enabled, prefs.in_app_enabled);
  assert.equal(saved.email_status.enabled, true);
  assert.equal((await client.sendTestEmail()).status, "QUEUED");
  await worker.runOnce();
  const deliveries = await client.getEmailDeliveries();
  assert.equal(deliveries.deliveries[0].status, "SENT");
  assert.match(ui.emailDeliveryLabel(deliveries.deliveries[0]), /no email sent/);
});
test("fault -> refused ON -> fake trip email -> reset -> recovery; other channel stays clear", async () => {
  await heartbeat();
  assert.equal((await event("trip-demo", "FAULT_TRIPPED")).body.results[0].result, "ACCEPTED");
  const breaker = await client.getBreaker("presentation-ch2");
  assert.equal(ui.reportedBreakerState(breaker), "TRIPPED");
  assert.equal(breaker.control_status.fault_status_fresh, true);
  assert.equal(ui.reportedBreakerState(await client.getBreaker("presentation")), "OFF");
  await assert.rejects(client.commandBreaker("presentation-ch2", "ON"), e => e.code === "BREAKER_TRIPPED");
  const alerts = await client.getAlerts({ breaker_id: "presentation-ch2", status: "active" });
  await client.acknowledgeAlert(alerts[0].id);
  assert.equal(ui.reportedBreakerState(await client.getBreaker("presentation-ch2")), "TRIPPED");
  const events = await client.getBreakerEvents("presentation-ch2");
  assert.equal(events.events[0].event_type, "FAULT_TRIPPED");
  assert.equal((await client.getProtectionConfig("presentation-ch2")).remote_configuration_supported, false);
  sender.script.push("transient");
  await worker.runOnce();
  assert.ok((await client.getEmailDeliveries()).deliveries.some(d => d.kind === "FAULT_TRIPPED" && d.status === "PENDING"));
  await h.q("UPDATE email_outbox SET next_attempt_at=NOW()-INTERVAL '1 second' WHERE status='PENDING'");
  await worker.runOnce();
  assert.equal((await event("reset-demo", "FAULT_RESET")).body.results[0].result, "ACCEPTED");
  await worker.runOnce();
  const rows = (await client.getEmailDeliveries()).deliveries;
  assert.ok(rows.some(d => d.kind === "FAULT_TRIPPED" && d.status === "SENT"));
  assert.ok(rows.some(d => d.kind === "FAULT_RESET" && d.status === "SENT"));
  assert.equal(ui.reportedBreakerState(await client.getBreaker("presentation-ch2")), "OFF");
  await h.q("UPDATE breakers SET fault_status_received_at=NOW()-INTERVAL '5 minutes' WHERE breaker_id='presentation-ch2'");
  assert.equal((await client.getBreaker("presentation-ch2")).control_status.fault_status_fresh, false);
});
test("email paused/removed never affects telemetry or channel status; worker state stays explicit", async () => {
  process.env.EMAIL_WORKER_DISABLED = "true";
  assert.equal((await client.getNotificationPreferences()).email_status.worker_enabled, false);
  assert.equal((await heartbeat()).status, 200);
  await client.sendTestEmail();
  const removed = await client.removeEmailRecipient();
  assert.equal(removed.email.address, null);
  assert.equal(removed.email_enabled, false);
  assert.ok((await client.getEmailDeliveries()).deliveries.some(d => d.kind === "TEST" && d.status === "CANCELLED"));
  assert.equal(ui.reportedBreakerState(await client.getBreaker("presentation")), "OFF");
  delete process.env.EMAIL_WORKER_DISABLED;
});
