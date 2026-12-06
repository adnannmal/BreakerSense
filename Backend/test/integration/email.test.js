// Email: recipient verification/isolation, outbox atomicity and dedup, policy for queued mail,
// worker retries/timeouts/permanent failure/lease recovery. Uses the in-memory fake sender only;
// nothing here can reach a real provider or inbox.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");
const { FakeSender, ResendSender } = require("../../services/email/senders");
const { EmailWorker, backoffSeconds, sanitizeError } = require("../../services/email/worker");

let h, alice, bob, key, sender, worker;
const quiet = { error: () => {}, log: () => {} };
const cfg = { pollMs: 50, batchSize: 20, leaseSeconds: 30, timeoutMs: 200, backoffBaseSeconds: 30, backoffMaxSeconds: 3600, maxAgeHours: 24 };
let seq = 1;
const reading = (channel_index, current, extra = {}) => ({
  channel_index, voltage_v: 120, current_a: current, power_w: 120 * current, energy_kwh: 1, frequency_hz: 60,
  power_factor: 1, sensor_ok: true, reported_output_state: "ON", ...extra,
});
const telemetry = (channels) => h.telemetry(key, { controller_id: "mail-ctrl", sequence: seq++, channels });
const outbox = (userId, extra = "") => h.q(`SELECT * FROM email_outbox WHERE user_id = $1 ${extra} ORDER BY id`, [userId]);
const userIdOf = async (email) => (await h.q(`SELECT id FROM users WHERE username = $1`, [email]))[0].id;
const makeDue = () => h.q(`UPDATE email_outbox SET next_attempt_at = NOW() - INTERVAL '1 second' WHERE status = 'PENDING'`);

async function verify(user, address) {
  const set = await h.request("PUT", "/alerts/preferences/email", { token: user.token, body: { address } });
  assert.equal(set.status, 202, JSON.stringify(set.body));
  await worker.runOnce();
  const mail = sender.sent.filter((m) => m.to === address.toLowerCase()).pop();
  const code = mail.text.match(/Confirmation code: ([A-Z0-9]{8})/)[1];
  const ok = await h.request("POST", "/alerts/preferences/email/verify", { token: user.token, body: { code } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  return ok;
}

before(async () => {
  h = await startHarness({ env: { EMAIL_PROVIDER: "fake", EMAIL_FROM: "BreakerSense <alerts@example.invalid>", RATE_LIMIT_EMAIL_MAX: "1000", RATE_LIMIT_EMAIL_VERIFY_MAX: "1000" } });
  sender = new FakeSender();
  worker = new EmailWorker({ pool: h.pool, sender, from: "BreakerSense <alerts@example.invalid>", log: quiet, config: cfg });
  alice = await h.registerUser();
  bob = await h.registerUser();
  key = await h.addDevice(alice.token, "mail-ctrl");
  await h.addBreaker(alice.token, "mail-ctrl", "mail-ctrl-ch2", 2, { name: "Bench", thresholds: { current_threshold: 5 } });
});
after(async () => {
  delete process.env.EMAIL_PROVIDER;
  return h && h.close();
});

test("recipient must be verified before email can be enabled; codes are single-use and attempt-limited", async () => {
  const prefs = await h.request("GET", "/alerts/preferences", { token: alice.token });
  assert.equal(prefs.body.capabilities.email, true);
  assert.equal(prefs.body.email_status.provider_configured, true);
  assert.equal(prefs.body.email_status.recipient_verified, false);
  assert.equal(prefs.body.in_app_enabled, true, "in-app preference preserved");

  const early = await h.request("PUT", "/alerts/preferences", { token: alice.token, body: { email_enabled: true } });
  assert.equal(early.status, 409);
  assert.equal(early.body.code, "EMAIL_NOT_VERIFIED");
  assert.equal((await h.request("PUT", "/alerts/preferences/email", { token: alice.token, body: { address: "not-an-email" } })).status, 400);

  const set = await h.request("PUT", "/alerts/preferences/email", { token: alice.token, body: { address: "Alice@Example.test" } });
  assert.equal(set.status, 202);
  assert.equal(set.body.email.address, "alice@example.test");
  assert.equal(set.body.email.verification_pending, true);
  assert.equal(set.body.verification_email.status, "QUEUED", "queued is not delivered");
  assert.equal(sender.sent.length, 0, "nothing is sent inside the request");

  await worker.runOnce();
  assert.equal(sender.sent.length, 1);
  const code = sender.sent[0].text.match(/Confirmation code: ([A-Z0-9]{8})/)[1];
  const [verifyRow] = await outbox(await userIdOf(alice.email), "AND kind = 'VERIFY'");
  assert.equal(verifyRow.status, "SENT");
  assert.equal(verifyRow.body_text, "[redacted]", "the code is not kept in the outbox after sending");

  const wrong = await h.request("POST", "/alerts/preferences/email/verify", { token: alice.token, body: { code: "AAAAAAAA" } });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, "INVALID_CODE");
  assert.equal(wrong.body.attempts_left, 4);
  const ok = await h.request("POST", "/alerts/preferences/email/verify", { token: alice.token, body: { code } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.email.verified, true);
  assert.equal((await h.request("POST", "/alerts/preferences/email/verify", { token: alice.token, body: { code } })).status, 409, "single use");

  const on = await h.request("PUT", "/alerts/preferences", { token: alice.token, body: { email_enabled: true } });
  assert.equal(on.status, 200);
  assert.equal(on.body.email_enabled, true);
  assert.equal(on.body.email_status.enabled, true);
});

test("a locked code needs a resend, and resends are throttled", async () => {
  await h.request("PUT", "/alerts/preferences/email", { token: bob.token, body: { address: "bob@example.test" } });
  for (let i = 0; i < 5; i++) await h.request("POST", "/alerts/preferences/email/verify", { token: bob.token, body: { code: "ZZZZZZZZ" } });
  const locked = await h.request("POST", "/alerts/preferences/email/verify", { token: bob.token, body: { code: "ZZZZZZZZ" } });
  assert.equal(locked.body.code, "CODE_LOCKED");
  const tooSoon = await h.request("POST", "/alerts/preferences/email/resend", { token: bob.token });
  assert.equal(tooSoon.status, 429);
  await h.q(`UPDATE notification_preferences SET email_verification_sent_at = NOW() - INTERVAL '2 minutes' WHERE user_id = $1`, [await userIdOf(bob.email)]);
  const resent = await h.request("POST", "/alerts/preferences/email/resend", { token: bob.token });
  assert.equal(resent.status, 202);
  const verifies = await outbox(await userIdOf(bob.email), "AND kind = 'VERIFY'");
  assert.deepEqual(verifies.map((r) => r.status), ["CANCELLED", "PENDING"], "older code email superseded");
});

test("sustained overload -> exactly one warning email to the owner's verified address only", async () => {
  await verify(bob, "bob@example.test");
  await h.request("PUT", "/alerts/preferences", { token: bob.token, body: { email_enabled: true } });
  const aliceId = await userIdOf(alice.email);
  const bobId = await userIdOf(bob.email);

  for (let i = 0; i < 6; i++) await telemetry([reading(2, 9)]); // 9 A > 5 A, repeated samples
  const rows = await outbox(aliceId, "AND kind = 'WARNING_OPENED'");
  assert.equal(rows.length, 1, "deduplicated: one incident, one email");
  assert.equal((await outbox(bobId, "AND kind LIKE 'WARNING%'")).length, 0, "never to another account");

  await worker.runOnce();
  const mail = sender.sent.find((m) => m.subject.includes("Warning: Current above limit"));
  assert.ok(mail, "warning subject is distinct from a trip");
  assert.equal(mail.to, "alice@example.test");
  assert.match(mail.text, /Observed: 9A/);
  assert.match(mail.text, /Warning limit: 5A/);
  assert.match(mail.text, /Controller \/ channel: mail-ctrl \/ 2/);
  assert.match(mail.text, /not an electrical trip limit/);
  assert.doesNotMatch(mail.text, /match\)/, "no classifier labels in email");
  assert.match(mail.text, /physical contact position is not measured/);
  assert.equal(mail.idempotencyKey, rows[0].delivery_key);

  const list = await h.request("GET", "/alerts/email-deliveries", { token: alice.token });
  const delivered = list.body.deliveries.find((d) => d.kind === "WARNING_OPENED");
  assert.equal(delivered.status, "SENT");
  assert.equal(delivered.provider_accepted, true);
  assert.equal(delivered.recipient, "a***@example.test");
  assert.equal(delivered.body_text, undefined, "no bodies in the API");
  const bobList = await h.request("GET", "/alerts/email-deliveries", { token: bob.token });
  assert.ok(bobList.body.deliveries.every((d) => d.kind !== "WARNING_OPENED"));
});

test("recovery email is held for the cooldown and cancelled if the warning reopens", async () => {
  const aliceId = await userIdOf(alice.email);
  await telemetry([reading(2, 1)]); // resolves
  let [resolved] = await outbox(aliceId, "AND kind = 'WARNING_RESOLVED'");
  assert.equal(resolved.status, "PENDING");
  assert.ok(new Date(resolved.next_attempt_at) > new Date(Date.now() + 200_000), "held for the cooldown");
  await worker.runOnce();
  [resolved] = await outbox(aliceId, "AND kind = 'WARNING_RESOLVED'");
  assert.equal(resolved.status, "PENDING", "not sent early");

  for (let i = 0; i < 3; i++) await telemetry([reading(2, 9)]); // reopens inside the cooldown (same incident)
  assert.equal((await outbox(aliceId, "AND kind = 'WARNING_OPENED'")).length, 1, "flapping does not re-send the opening email");
  await makeDue();
  await worker.runOnce();
  [resolved] = await outbox(aliceId, "AND kind = 'WARNING_RESOLVED'");
  assert.equal(resolved.status, "CANCELLED");
  assert.equal(resolved.cancelled_reason, "INCIDENT_REOPENED");

  await telemetry([reading(2, 1)]); // resolves again, stays resolved
  await makeDue();
  await worker.runOnce();
  const sent = await outbox(aliceId, "AND kind = 'WARNING_RESOLVED' AND status = 'SENT'");
  assert.equal(sent.length, 1);
  assert.ok(sender.sent.some((m) => m.subject.startsWith("[BreakerSense] Warning cleared")));
});

test("actual trip, delayed trip and reset emails; manual OFF / demo timeout send nothing", async () => {
  const aliceId = await userIdOf(alice.email);
  const ev = (list) => h.request("POST", "/api/device/v1/events", { apiKey: key, body: { controller_id: "mail-ctrl", events: list } });
  const before = (await outbox(aliceId)).length;
  await ev([
    { event_id: "m-timeout", channel_index: 2, event_type: "DEMO_TIMEOUT_OFF", occurred_at: new Date().toISOString(), reported_output_state: "OFF" },
    { event_id: "m-manual", channel_index: 2, event_type: "OUTPUT_CHANGED", output_cause: "REMOTE_COMMAND", occurred_at: new Date().toISOString(), reported_output_state: "OFF" },
  ]);
  await telemetry([reading(2, 0, { reported_output_state: "OFF" })]);
  assert.equal((await outbox(aliceId)).length, before, "ordinary OFF and the 30 s timeout are not trips");

  await ev([{
    event_id: "m-trip", channel_index: 2, event_type: "FAULT_TRIPPED", fault_code: "OVER_CURRENT",
    occurred_at: new Date(Date.now() - 300_000).toISOString(), boot_id: "b1", uptime_ms: 1000,
    measured: { current_a: 0.45 }, limit: { current_a: 0.3 }, reported_output_state: "OFF", latched: true, protection_config_version: 1,
  }]);
  await ev([{ event_id: "m-reset", channel_index: 2, event_type: "FAULT_RESET", occurred_at: new Date().toISOString(), boot_id: "b1", uptime_ms: 400_000, latched: false, reported_output_state: "OFF" }]);
  await worker.runOnce();
  const tripMail = sender.sent.find((m) => m.subject.includes("TRIPPED: Over-current"));
  assert.ok(tripMail);
  assert.match(tripMail.subject, /delayed report/);
  assert.match(tripMail.text, /DELAYED REPORT/);
  assert.match(tripMail.text, /Measured at trip: Current 0.45A/);
  assert.match(tripMail.text, /Trip limit: Current 0.3A/);
  assert.match(tripMail.text, /Protection config version: 1/);
  assert.match(tripMail.text, /Reported output state: OFF/);
  assert.match(tripMail.text, /Status when this email was sent: resolved/, "incident resolved before sending is stated");
  const resetMail = sender.sent.find((m) => m.subject.includes("Fault reset reported"));
  assert.match(resetMail.text, /clears the latch only/);

  // Re-sending the same event does not queue a second email
  const n = (await outbox(aliceId)).length;
  await ev([{
    event_id: "m-trip", channel_index: 2, event_type: "FAULT_TRIPPED", fault_code: "OVER_CURRENT",
    occurred_at: (await h.q(`SELECT occurred_at FROM device_events WHERE event_id = 'm-trip'`))[0].occurred_at.toISOString(),
    boot_id: "b1", uptime_ms: 1000, measured: { current_a: 0.45 }, limit: { current_a: 0.3 }, reported_output_state: "OFF", latched: true, protection_config_version: 1,
  }]);
  assert.equal((await outbox(aliceId)).length, n);
});

test("transient failure retries with backoff, timeout counts as transient, permanent failure is visible", async () => {
  const aliceId = await userIdOf(alice.email);
  sender.script.push("transient");
  const q = await h.request("POST", "/alerts/preferences/email/test", { token: alice.token });
  assert.equal(q.status, 202);
  await worker.runOnce();
  let [row] = await h.q(`SELECT * FROM email_outbox WHERE id = $1`, [q.body.id]);
  assert.equal(row.status, "PENDING");
  assert.equal(row.attempts, 1);
  assert.match(row.last_error, /PROVIDER_5XX/);
  assert.ok(new Date(row.next_attempt_at) > new Date(Date.now() + 20_000), "backoff scheduled");

  sender.script.push("hang");
  await makeDue();
  await worker.runOnce();
  [row] = await h.q(`SELECT * FROM email_outbox WHERE id = $1`, [q.body.id]);
  assert.equal(row.status, "PENDING");
  assert.equal(row.attempts, 2);
  assert.match(row.last_error, /TIMEOUT/);

  await makeDue();
  await worker.runOnce();
  [row] = await h.q(`SELECT * FROM email_outbox WHERE id = $1`, [q.body.id]);
  assert.equal(row.status, "SENT");
  assert.ok(row.provider_message_id);

  sender.script.push("permanent");
  const p = await h.request("POST", "/alerts/preferences/email/test", { token: alice.token });
  await worker.runOnce();
  [row] = await h.q(`SELECT * FROM email_outbox WHERE id = $1`, [p.body.id]);
  assert.equal(row.status, "FAILED");
  assert.doesNotMatch(row.last_error, /@/, "sanitized");

  // attempts exhausted -> FAILED
  const x = await h.request("POST", "/alerts/preferences/email/test", { token: alice.token });
  await h.q(`UPDATE email_outbox SET max_attempts = 1 WHERE id = $1`, [x.body.id]);
  sender.script.push("transient");
  await worker.runOnce();
  [row] = await h.q(`SELECT status FROM email_outbox WHERE id = $1`, [x.body.id]);
  assert.equal(row.status, "FAILED");
  assert.ok(aliceId);
});

test("a crashed worker's lease is recovered after restart; nothing is lost", async () => {
  const q = await h.request("POST", "/alerts/preferences/email/test", { token: alice.token });
  const crashed = new EmailWorker({ pool: h.pool, sender: new FakeSender(), log: quiet, config: cfg, workerId: "crashed" });
  const claimed = await crashed.claim(); // claimed, then "process died" before sending
  assert.ok(claimed.some((r) => String(r.id) === q.body.id));
  await worker.runOnce();
  let [row] = await h.q(`SELECT status, lease_owner FROM email_outbox WHERE id = $1`, [q.body.id]);
  assert.equal(row.status, "SENDING", "lease still valid: not double-sent");
  await h.q(`UPDATE email_outbox SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, [q.body.id]);
  await worker.runOnce();
  [row] = await h.q(`SELECT status, attempts FROM email_outbox WHERE id = $1`, [q.body.id]);
  assert.equal(row.status, "SENT");
  assert.equal(row.attempts, 2);
});

test("a provider outage never blocks telemetry ingestion", async () => {
  const down = new FakeSender({ script: Array(50).fill("transient") });
  const outage = new EmailWorker({ pool: h.pool, sender: down, log: quiet, config: cfg });
  for (let i = 0; i < 4; i++) {
    const r = await telemetry([reading(2, 9)]);
    assert.equal(r.status, 200);
  }
  await makeDue();
  await outage.runOnce();
  const r = await telemetry([reading(2, 1)]);
  assert.equal(r.status, 200);
  assert.equal(r.body.channels[0].result, "STORED");
});

test("disabling email or changing the recipient cancels queued mail; stale mail expires", async () => {
  const aliceId = await userIdOf(alice.email);
  await h.q(`UPDATE email_outbox SET status = 'CANCELLED' WHERE status = 'PENDING'`);
  for (let i = 0; i < 3; i++) await telemetry([reading(2, 12)]); // new incident (cooldown passed?) or refresh
  await h.q(
    `INSERT INTO email_outbox (user_id, recipient, kind, delivery_key, subject, body_text) VALUES ($1, 'alice@example.test', 'WARNING_OPENED', 'manual-1', 's', 'b')`,
    [aliceId]
  );
  await h.request("PUT", "/alerts/preferences", { token: alice.token, body: { email_enabled: false } });
  let [row] = await h.q(`SELECT status, cancelled_reason FROM email_outbox WHERE delivery_key = 'manual-1'`);
  assert.equal(row.status, "CANCELLED");
  assert.equal(row.cancelled_reason, "EMAIL_DISABLED");
  assert.equal((await h.request("GET", "/alerts/preferences", { token: alice.token })).body.in_app_enabled, true);

  await h.request("PUT", "/alerts/preferences", { token: alice.token, body: { email_enabled: true } });
  await h.q(
    `INSERT INTO email_outbox (user_id, recipient, kind, delivery_key, subject, body_text) VALUES ($1, 'alice@example.test', 'WARNING_OPENED', 'manual-2', 's', 'b')`,
    [aliceId]
  );
  const changed = await h.request("PUT", "/alerts/preferences/email", { token: alice.token, body: { address: "alice2@example.test" } });
  assert.equal(changed.status, 202);
  assert.equal(changed.body.email_enabled, false, "a new address must be verified again");
  [row] = await h.q(`SELECT status, cancelled_reason FROM email_outbox WHERE delivery_key = 'manual-2'`);
  assert.equal(row.cancelled_reason, "RECIPIENT_CHANGED");

  // Worker-side check too: a row for an old address that slipped through is cancelled, not sent.
  await h.q(
    `INSERT INTO email_outbox (user_id, recipient, kind, delivery_key, subject, body_text) VALUES ($1, 'alice@example.test', 'TEST', 'manual-3', 's', 'b')`,
    [aliceId]
  );
  await worker.runOnce();
  [row] = await h.q(`SELECT status, cancelled_reason FROM email_outbox WHERE delivery_key = 'manual-3'`);
  assert.equal(row.cancelled_reason, "RECIPIENT_CHANGED");

  await h.q(
    `INSERT INTO email_outbox (user_id, recipient, kind, delivery_key, subject, body_text, created_at) VALUES ($1, 'alice2@example.test', 'VERIFY', 'old-1', 's', 'b', NOW() - INTERVAL '2 days')`,
    [aliceId]
  );
  await worker.runOnce();
  [row] = await h.q(`SELECT status, cancelled_reason FROM email_outbox WHERE delivery_key = 'old-1'`);
  assert.equal(row.cancelled_reason, "EXPIRED_UNSENT");

  const del = await h.request("DELETE", "/alerts/preferences/email", { token: alice.token });
  assert.equal(del.body.email.address, null);
  assert.equal(del.body.email_enabled, false);
});

test("backoff is bounded; errors are sanitized; the Resend adapter maps HTTP results without a real network", async () => {
  const c = { backoffBaseSeconds: 30, backoffMaxSeconds: 3600 };
  assert.equal(backoffSeconds(1, c, () => 0.5), 30);
  assert.equal(backoffSeconds(3, c, () => 0.5), 120);
  assert.equal(backoffSeconds(20, c, () => 0.5), 3600);
  assert.equal(sanitizeError(Object.assign(new Error("bad to someone@example.com key re_ABCDEFGHIJKLMNOPQRSTUVWXYZ"), { code: "X" })), "X: bad to [address] key [redacted]");

  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    const status = calls.length === 1 ? 200 : calls.length === 2 ? 503 : 422;
    return { ok: status === 200, status, json: async () => ({ id: "msg_1" }) };
  };
  const s = new ResendSender({ apiKey: "test-key", fetchImpl: fakeFetch, baseUrl: "http://provider.invalid" });
  const ok = await s.send({ to: "a@example.test", from: "f@example.invalid", subject: "s", text: "t", idempotencyKey: "k1" });
  assert.equal(ok.providerMessageId, "msg_1");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "k1");
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-key");
  await assert.rejects(s.send({ to: "a@example.test", subject: "s", text: "t" }), (e) => e.permanent === false);
  await assert.rejects(s.send({ to: "a@example.test", subject: "s", text: "t" }), (e) => e.permanent === true);
});
