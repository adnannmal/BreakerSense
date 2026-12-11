// PR15 regressions: local disposable database + fake sender only.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");
const { FakeSender } = require("../../services/email/senders");
const { EmailWorker } = require("../../services/email/worker");
const { registerVerifiedProfile, unregisterProfile } = require("../../services/controlStatus");
let h, serial = 1;
before(async () => { h = await startHarness({ env: { EMAIL_PROVIDER: "fake", RATE_LIMIT_EMAIL_MAX: "1000" } }); });
after(async () => h && h.close());
const stamp = (ago) => new Date(Date.now() - ago).toISOString();
async function fixture(name) {
  const owner = await h.registerUser();
  const apiKey = await h.addDevice(owner.token, name);
  const userId = (await h.q("SELECT id FROM users WHERE username = $1", [owner.email]))[0].id;
  await h.q(`INSERT INTO notification_preferences(user_id,email_address,email_verified_at,email_enabled,email_recovery_enabled)
    VALUES($1,$2,NOW(),true,true) ON CONFLICT(user_id) DO UPDATE SET email_address=$2,
    email_verified_at=NOW(),email_enabled=true,email_recovery_enabled=true`, [userId, `${name}@example.test`]);
  return { owner, apiKey, userId, name };
}
const values = { channel_index: 1, voltage_v: 120, current_a: 0, power_w: 0, frequency_hz: 60,
  power_factor: 1, energy_kwh: 1, sensor_ok: true, reported_output_state: "OFF" };
const telemetry = (f, time, extra = {}, profile = "pzem-v1-dual-demo-8") => h.telemetry(f.apiKey, {
  controller_id: f.name, sequence: serial++, recorded_at: time, firmware_version: profile,
  channels: [{ ...values, fault_state: "CLEAR", fault_latched: false, ...extra }],
});
const event = (f, input) => h.request("POST", "/api/device/v1/events", {
  apiKey: f.apiKey, body: { controller_id: f.name, events: [{ channel_index: 1, reported_output_state: "OFF", ...input }] },
});
const trip = (f, id, at, extra = {}) => event(f, { event_id: id, event_type: "FAULT_TRIPPED", fault_code: "OVER_CURRENT",
  occurred_at: at, latched: true, boot_id: "boot-a", uptime_ms: 20000, ...extra });
const on = (f) => h.request("POST", `/api/breakers/${f.name}/commands`, { token: f.owner.token, body: { action: "ON" } });
async function claimed(id, workerId) {
  return (await h.q(`UPDATE email_outbox SET status='SENDING',lease_owner=$2,
    lease_expires_at=NOW()+INTERVAL '30 seconds',attempts=attempts+1 WHERE id=$1 RETURNING *`, [id, workerId]))[0];
}
function mailWorker() {
  const sender = new FakeSender();
  const worker = new EmailWorker({ pool: h.pool, sender, workerId: "followup-test" });
  return { sender, worker };
}

test("a delayed CLEAR reading cannot roll back a newer event latch or allow ON", async () => {
  const f = await fixture("stale-clear");
  await telemetry(f, stamp(30000));
  assert.equal((await trip(f, "new-trip", stamp(10000))).body.results[0].status_effect, "APPLIED");
  await telemetry(f, stamp(20000));
  const row = (await h.q("SELECT * FROM breakers WHERE breaker_id=$1", [f.name]))[0];
  assert.equal(row.fault_state, "TRIPPED"); assert.equal(row.fault_latched, true);
  assert.equal(row.fault_status_source, "event"); assert.equal(row.fault_status_clock_known, true);
  assert.equal((await on(f)).body.error.code, "BREAKER_TRIPPED");
  assert.equal((await h.q("SELECT resolved FROM alerts WHERE breaker_id=$1", [f.name]))[0].resolved, false);
});

test("clockless CLEAR is conservative; matching heartbeats preserve event boot ordering", async () => {
  const f = await fixture("clock-proof");
  await telemetry(f, stamp(30000));await trip(f, "ordered-trip", stamp(20000));
  await telemetry(f, null);
  assert.equal((await h.q("SELECT fault_latched FROM breakers WHERE breaker_id=$1", [f.name]))[0].fault_latched, true);
  await telemetry(f, stamp(10000), { fault_state: "TRIPPED", fault_code: "OVER_CURRENT", fault_latched: true, fault_event_id: "ordered-trip" });
  const row = (await h.q("SELECT * FROM breakers WHERE breaker_id=$1", [f.name]))[0];
  assert.equal(row.fault_status_boot_id, "boot-a"); assert.equal(Number(row.fault_status_uptime_ms), 20000);
  const reset = await event(f, { event_id: "clockless-reset", event_type: "FAULT_RESET", occurred_at: null,
    boot_id: "boot-a", uptime_ms: 21000, latched: false });
  assert.equal(reset.body.results[0].status_effect, "APPLIED");
});

test("reset email survives telemetry-first delivery, once per incident, for both timestamp orders", async () => {
  for (const staleReset of [true, false]) {
    const f = await fixture(staleReset ? "reset-stale" : "reset-newer");
    await trip(f, "trip", stamp(40000));
    await telemetry(f, stamp(staleReset ? 10000 : 20000), { fault_event_id: "reset" });
    const reset = { event_id: "reset", event_type: "FAULT_RESET", occurred_at: stamp(staleReset ? 20000 : 10000),
      boot_id: "boot-a", uptime_ms: 30000, latched: false };
    assert.equal((await event(f, reset)).status, 200);
    assert.equal((await event(f, reset)).body.results[0].result, "DUPLICATE");
    await event(f, { ...reset, event_id: "extra-reset", uptime_ms: 31000, occurred_at: stamp(5000) });
    const recoveries = await h.q("SELECT * FROM email_outbox WHERE user_id=$1 AND kind='FAULT_RESET'", [f.userId]);
    assert.equal(recoveries.length, 1);
    await trip(f, "new-incident", stamp(1000), { uptime_ms: 40000 });
    await event(f, { ...reset, event_id: "late-old-reset", uptime_ms: 32000, occurred_at: stamp(4000) });
    assert.equal((await h.q("SELECT fault_latched FROM breakers WHERE breaker_id=$1", [f.name]))[0].fault_latched, true);
    assert.equal((await h.q("SELECT COUNT(*)::int n FROM email_outbox WHERE user_id=$1 AND kind='FAULT_RESET'", [f.userId]))[0].n, 1);
  }
});

test("a clockless startup latch gains an ordering anchor before password recovery", async () => {
  const f = await fixture("startup-clock-anchor");
  const latch = { fault_state: "TRIPPED", fault_code: "OVER_POWER", fault_latched: true, fault_event_id: "persisted-trip" };
  await telemetry(f, null, latch);
  let row = (await h.q("SELECT * FROM breakers WHERE breaker_id=$1", [f.name]))[0];
  assert.equal(row.fault_status_clock_known, false);
  await telemetry(f, stamp(4000), latch);
  row = (await h.q("SELECT * FROM breakers WHERE breaker_id=$1", [f.name]))[0];
  assert.equal(row.fault_latched, true);
  assert.equal(row.fault_event_id, "persisted-trip");
  assert.equal(row.fault_status_clock_known, true);
  const reset = await event(f, { event_id:"remote-reset", event_type:"FAULT_RESET", occurred_at:stamp(1000),
    boot_id:"new-boot", uptime_ms:20000, latched:false });
  assert.equal(reset.body.results[0].status_effect, "APPLIED");
  row = (await h.q("SELECT * FROM breakers WHERE breaker_id=$1", [f.name]))[0];
  assert.equal(row.fault_latched, false);
  assert.equal(row.fault_state, "CLEAR");
});

test("known-clock CLEAR cannot outrun a clockless latch until the skew bound proves order", async () => {
  const f = await fixture("startup-clock-transition");
  await telemetry(f, null, {fault_state:"TRIPPED",fault_code:"OVER_POWER",fault_latched:true,fault_event_id:"old-trip"});
  await telemetry(f, stamp(2000), {fault_event_id:"reset"});
  assert.equal((await h.q("SELECT fault_latched FROM breakers WHERE breaker_id=$1", [f.name]))[0].fault_latched, true);
  await h.q("UPDATE breakers SET fault_status_received_at=NOW()-INTERVAL '301 seconds' WHERE breaker_id=$1", [f.name]);
  await telemetry(f, stamp(500), {fault_event_id:"reset"});
  const row = (await h.q("SELECT * FROM breakers WHERE breaker_id=$1", [f.name]))[0];
  assert.equal(row.fault_latched, false);
  assert.equal(row.fault_status_clock_known, true);
  // An older delayed trip cannot undo that newer clear status.
  const stale = await trip(f, "delayed-trip", stamp(10000));
  assert.equal(stale.body.results[0].status_effect, "STALE");
  assert.equal((await h.q("SELECT fault_latched FROM breakers WHERE breaker_id=$1", [f.name]))[0].fault_latched, false);
});

test("expired and superseded claimed verification mail is cancelled before fake delivery", async () => {
  const f = await fixture("verification");
  const { sender, worker } = mailWorker();
  await h.request("PUT", "/alerts/preferences/email", { token: f.owner.token, body: { address: "verify-new@example.test" } });
  let row = (await h.q("SELECT * FROM email_outbox WHERE user_id=$1 AND kind='VERIFY' ORDER BY id DESC", [f.userId]))[0];
  assert.ok(row.verification_hash);
  await h.q("UPDATE notification_preferences SET email_verification_expires_at=NOW()-INTERVAL '1 minute' WHERE user_id=$1", [f.userId]);
  assert.equal(await worker.process(await claimed(row.id, worker.workerId)), "cancelled");
  assert.equal(sender.sent.length, 0);
  await h.q("UPDATE notification_preferences SET email_verification_sent_at=NOW()-INTERVAL '2 minutes' WHERE user_id=$1", [f.userId]);
  await h.request("POST", "/alerts/preferences/email/resend", { token: f.owner.token });
  row = (await h.q("SELECT * FROM email_outbox WHERE user_id=$1 AND kind='VERIFY' ORDER BY id DESC", [f.userId]))[0];
  const old = await claimed(row.id, worker.workerId);
  await h.q("UPDATE notification_preferences SET email_verification_sent_at=NOW()-INTERVAL '2 minutes' WHERE user_id=$1", [f.userId]);
  await h.request("POST", "/alerts/preferences/email/resend", { token: f.owner.token });
  assert.equal(await worker.process(old), "cancelled"); assert.equal(sender.sent.length, 0);
  const fresh = (await h.q("SELECT * FROM email_outbox WHERE user_id=$1 AND kind='VERIFY' ORDER BY id DESC", [f.userId]))[0];
  assert.equal(await worker.process(await claimed(fresh.id, worker.workerId)), "sent");
  const code = sender.sent[0].text.match(/Confirmation code: ([A-Z0-9]{8})/)[1];
  assert.equal((await h.request("POST", "/alerts/preferences/email/verify", { token: f.owner.token, body: { code } })).status, 200);
});

test("recovery opt-out cancels pending and claimed recoveries while retaining opening alerts", async () => {
  const f = await fixture("recovery-pref"); const { sender, worker } = mailWorker();
  const rows = [];
  for (const kind of ["WARNING_RESOLVED", "FAULT_RESET", "WARNING_OPENED"]) rows.push((await h.q(
    "INSERT INTO email_outbox(user_id,recipient,kind,delivery_key,subject,body_text) VALUES($1,$2,$3,$3,'test','test') RETURNING *",
    [f.userId, "recovery-pref@example.test", kind]))[0]);
  const inFlight = await claimed(rows[1].id, worker.workerId);
  assert.equal((await h.request("PUT", "/alerts/preferences", { token: f.owner.token, body: { email_recovery_enabled: false } })).status, 200);
  assert.equal((await h.q("SELECT status FROM email_outbox WHERE id=$1", [rows[0].id]))[0].status, "CANCELLED");
  assert.equal(await worker.process(inFlight), "cancelled"); assert.equal(sender.sent.length, 0);
  assert.equal((await h.q("SELECT status FROM email_outbox WHERE id=$1", [rows[2].id]))[0].status, "PENDING");
});

test("a reported protection rollback blocks ON and redelivers only the latest desired version", async () => {
  const f = await fixture("config-rollback"); const profile = "test-followup-protection";
  registerVerifiedProfile(profile, { profile: "test-only", remote_on_off: true, fault_telemetry: true,
    protection_config_remote: true, protection_config_reported: true, requires_protection_state_for_on: true });
  try {
    await telemetry(f, null, {}, profile);
    for (const version of [1, 2]) {
      const requested = await h.request("PUT", `/api/breakers/${f.name}/protection-config`, {
        token: f.owner.token, body: { settings: { current_a_max: version === 1 ? 10 : 0.3 } } });
      assert.equal(requested.status, 202);
      const ack = await event(f, { event_id: `apply-${version}`, event_type: "PROTECTION_CONFIG_APPLIED",
        protection_config_version: version, occurred_at: stamp(10000) });
      assert.equal(ack.body.results[0].protection_config, "APPLIED");
    }
    await telemetry(f, null, { protection_config_version: 1 }, profile);
    assert.equal((await on(f)).body.error.code, "PROTECTION_CONFIG_PENDING");
    const poll = await h.request("POST", "/api/device/v1/commands/poll", { apiKey: f.apiKey, body: { controller_id: f.name } });
    assert.deepEqual(poll.body.protection_configs.map(c => c.version), [2]);
    assert.equal((await h.q("SELECT status FROM protection_configs WHERE breaker_id=$1 AND version=2", [f.name]))[0].status, "APPLIED");
    const ack = await event(f, { event_id: "reapply-2", event_type: "PROTECTION_CONFIG_APPLIED", protection_config_version: 2, occurred_at: stamp(1000) });
    assert.equal(ack.body.results[0].protection_config, "APPLIED");
    await telemetry(f, null, { protection_config_version: 2 }, profile);
    assert.equal((await on(f)).status, 202);
    const obsolete = await event(f, { event_id: "obsolete-1", event_type: "PROTECTION_CONFIG_APPLIED", protection_config_version: 1, occurred_at: stamp(500) });
    assert.equal(obsolete.body.results[0].protection_config, "NO_MATCHING_REQUEST");
  } finally { unregisterProfile(profile); }
});

test("a stale worker cannot send a row after lease ownership moves to another worker", async () => {
  const f = await fixture("lease-owner"); const { sender, worker } = mailWorker();
  const row = (await h.q(`INSERT INTO email_outbox(user_id,recipient,kind,delivery_key,subject,body_text)
    VALUES($1,'lease-owner@example.test','TEST','lease-owner-check','test','test') RETURNING *`, [f.userId]))[0];
  const old = await claimed(row.id, worker.workerId);
  await h.q("UPDATE email_outbox SET lease_owner='replacement-worker' WHERE id=$1", [row.id]);
  assert.equal(await worker.process(old), "skipped"); assert.equal(sender.sent.length, 0);
});

test("migration metadata distinguishes device clocks and cancels legacy unbound verification mail", async () => {
  const f = await fixture("upgrade-metadata");
  await trip(f, "known-clock", stamp(10000));
  await h.q("UPDATE breakers SET fault_status_clock_known=false WHERE breaker_id=$1", [f.name]);
  const row = (await h.q(`INSERT INTO email_outbox(user_id,recipient,kind,delivery_key,subject,body_text)
    VALUES($1,'upgrade-metadata@example.test','VERIFY','legacy-unbound-code','test','old-code') RETURNING *`, [f.userId]))[0];
  await require("../../migrations/012_fault_ordering_email_generation").up(h.pool);
  assert.equal((await h.q("SELECT fault_status_clock_known FROM breakers WHERE breaker_id=$1", [f.name]))[0].fault_status_clock_known, true);
  const cancelled = (await h.q("SELECT * FROM email_outbox WHERE id=$1", [row.id]))[0];
  assert.equal(cancelled.status, "CANCELLED"); assert.equal(cancelled.body_text, "[redacted]");
  assert.equal(cancelled.cancelled_reason, "VERIFICATION_GENERATION_UNKNOWN");
});

test("a slow sender does not reserve untouched batch rows away from another worker", async () => {
  const flush = mailWorker(); flush.worker.cfg.batchSize = 100; await flush.worker.runOnce();
  const f = await fixture("concurrent-mail");
  for (let i = 0; i < 3; i++) await h.q(`INSERT INTO email_outbox(user_id,recipient,kind,delivery_key,subject,body_text)
    VALUES($1,'concurrent-mail@example.test','TEST',$2,'test','test')`, [f.userId, `concurrent-${i}`]);
  let started, release;
  const entered = new Promise(resolve => { started = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  const calls = [];
  const a = new EmailWorker({ pool: h.pool, workerId: "batch-a", sender: { name: "fake-barrier", async send(message) {
    calls.push(message.idempotencyKey); started(); await barrier; return { providerMessageId: "fake-a" };
  } } });
  const b = new EmailWorker({ pool: h.pool, workerId: "batch-b", sender: { name: "fake-immediate", async send(message) {
    calls.push(message.idempotencyKey); return { providerMessageId: "fake-b" };
  } } });
  a.cfg.batchSize = b.cfg.batchSize = 3;
  const running = a.runOnce();
  await entered;
  let other;
  try { other = await b.runOnce(); } finally { release(); }
  const first = await running;
  assert.equal(other.sent, 2); assert.equal(first.sent, 1);
  assert.equal(calls.length, 3); assert.equal(new Set(calls).size, 3);
});
