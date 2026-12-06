// Transactional ingestion: rollback on mid-packet failure, durable duplicate detection,
// concurrent retries, out-of-order live state, and appliance-classifier failure isolation.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");

let h, user, key;

const ch = (channel_index, power_w, extra = {}) => ({
  channel_index,
  voltage_v: 120,
  current_a: Math.round((power_w / 120) * 1000) / 1000,
  power_w,
  energy_kwh: 1,
  frequency_hz: 60,
  power_factor: 1,
  sensor_ok: true,
  reported_output_state: "ON",
  ...extra,
});
const count = async (sql, params) => (await h.q(sql, params))[0].n;

before(async () => {
  h = await startHarness();
  user = await h.registerUser();
  key = await h.addDevice(user.token, "ing-a");
  await h.addBreaker(user.token, "ing-a", "ing-a-ch2", 2, { thresholds: { current_threshold: 5 } });
});
after(async () => h && h.close());

test("a failure on channel 2 rolls back channel 1 and the sequence; the retry is then stored, not 'duplicate'", async () => {
  await h.q(`
    CREATE OR REPLACE FUNCTION fail_on_666() RETURNS trigger AS $$
    BEGIN IF NEW.power = 666 THEN RAISE EXCEPTION 'injected storage failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;`);
  await h.q(`CREATE TRIGGER fail_on_666 BEFORE INSERT ON readings_log FOR EACH ROW EXECUTE FUNCTION fail_on_666()`);
  const before1 = await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = 'ing-a'`);
  try {
    const r = await h.telemetry(key, { controller_id: "ing-a", sequence: 100, channels: [ch(1, 50), ch(2, 666)] });
    assert.equal(r.status, 500, "storage failure is never acknowledged");
    assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = 'ing-a'`), before1, "channel 1 rolled back");
    assert.equal(await count(`SELECT COUNT(*)::int n FROM telemetry_receipts WHERE controller_id = 'ing-a' AND sequence = 100`), 0);
  } finally {
    await h.q(`DROP TRIGGER fail_on_666 ON readings_log`);
  }
  const retry = await h.telemetry(key, { controller_id: "ing-a", sequence: 100, channels: [ch(1, 50), ch(2, 60)] });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.duplicate, false);
  assert.deepEqual(retry.body.channels.map((c) => c.result), ["STORED", "STORED"]);
});

test("an old retry is still a duplicate after newer packets (durable, not only last_sequence)", async () => {
  const t0 = new Date(Date.now() - 20_000).toISOString();
  await h.telemetry(key, { controller_id: "ing-a", sequence: 200, recorded_at: t0, channels: [ch(1, 40)] });
  await h.telemetry(key, { controller_id: "ing-a", sequence: 201, channels: [ch(1, 41)] });
  const n = await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = 'ing-a'`);
  const again = await h.telemetry(key, { controller_id: "ing-a", sequence: 200, recorded_at: t0, channels: [ch(1, 40)] });
  assert.equal(again.body.duplicate, true);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = 'ing-a'`), n);

  // Same sequence with a DIFFERENT device timestamp is a new sample (e.g. sequence journal reset).
  const reused = await h.telemetry(key, { controller_id: "ing-a", sequence: 200, recorded_at: new Date().toISOString(), channels: [ch(1, 42)] });
  assert.equal(reused.body.duplicate, false);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = 'ing-a'`), n + 1);
});

test("concurrent identical retries store exactly once", async () => {
  const body = { controller_id: "ing-a", sequence: 300, channels: [ch(1, 33), ch(2, 34)] };
  assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE sequence = 300`), 0);
  // Like the firmware, retry a 5xx with the same packet. (The PGlite test engine multiplexes all
  // connections over one backend and can reject an interleaved request with a 5xx; real Postgres
  // just waits on the row lock. Either way, nothing may be stored twice.)
  const send = async () => {
    for (let i = 0; i < 5; i++) {
      const r = await h.telemetry(key, body);
      if (r.status !== 500) return r;
    }
    throw new Error("telemetry kept failing");
  };
  const results = await Promise.all(Array.from({ length: 6 }, send));
  assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.status)));
  assert.equal(results.filter((r) => r.body.duplicate === false).length, 1);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE sequence = 300`), 2, "one row per channel");
});

test("out-of-order reports cannot change live state or open/resolve a current incident", async () => {
  const now = Date.now();
  // Newer: output OFF, 2 A (below 5 A limit)
  await h.telemetry(key, { controller_id: "ing-a", sequence: 400, recorded_at: new Date(now).toISOString(), channels: [ch(2, 240, { reported_output_state: "OFF" })] });
  // Older, delayed: output ON, 10 A three times -> history only
  for (const [i, seq] of [397, 398, 399].entries()) {
    const r = await h.telemetry(key, { controller_id: "ing-a", sequence: seq, recorded_at: new Date(now - 10_000 + i * 1000).toISOString(), channels: [ch(2, 1200)] });
    assert.equal(r.body.channels[0].result, "STORED_OUT_OF_ORDER");
    assert.equal(r.body.channels[0].live_state_updated, false);
  }
  let b = await h.request("GET", "/api/breakers/ing-a-ch2", { token: user.token });
  assert.equal(b.body.reported_contactor_state, "OFF", "older ON report did not replace newer OFF");
  assert.equal(b.body.latest.power, 240);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ing-a-ch2'`), 0, "history did not open an incident");

  // A current overload opens an incident ...
  for (const seq of [401, 402, 403]) {
    await h.telemetry(key, { controller_id: "ing-a", sequence: seq, recorded_at: new Date(now + (seq - 400) * 1000).toISOString(), channels: [ch(2, 1200)] });
  }
  assert.equal(await count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ing-a-ch2' AND resolved = FALSE`), 1);
  // ... and a delayed OLD normal reading cannot resolve it.
  await h.telemetry(key, { controller_id: "ing-a", sequence: 390, recorded_at: new Date(now - 30_000).toISOString(), channels: [ch(2, 100)] });
  assert.equal(await count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ing-a-ch2' AND resolved = FALSE`), 1);
  // A current normal reading resolves it, with a resolution timestamp.
  await h.telemetry(key, { controller_id: "ing-a", sequence: 404, recorded_at: new Date(now + 5000).toISOString(), channels: [ch(2, 100)] });
  const [a] = await h.q(`SELECT resolved, resolved_at, resolved_reason FROM alerts WHERE breaker_id = 'ing-a-ch2'`);
  assert.equal(a.resolved, true);
  assert.ok(a.resolved_at);
  assert.equal(a.resolved_reason, "BELOW_RESET_LEVEL");
});

test("current warnings need sustained samples and reopen as the same incident inside the cooldown", async () => {
  const k2 = await h.addDevice(user.token, "ing-flap", { capacity_amps: 5 });
  const send = (current) => h.sendReading(k2, { device_id: "ing-flap", voltage: 120, current, power: 120 * current });
  await send(9);
  await send(1);
  await send(9);
  await send(9);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ing-flap'`), 0, "2 high samples after a normal one do not alert");
  await send(9);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ing-flap'`), 1);
  await send(4.9); // inside hysteresis band (5 * 0.95 = 4.75): stays open
  assert.equal(await count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ing-flap' AND resolved = FALSE`), 1);
  await send(1); // resolves
  for (let i = 0; i < 3; i++) await send(9); // trips again inside cooldown
  const rows = await h.q(`SELECT resolved, occurrence_count FROM alerts WHERE breaker_id = 'ing-flap'`);
  assert.equal(rows.length, 1, "flapping reuses the same incident");
  assert.equal(rows[0].resolved, false);
  assert.equal(rows[0].occurrence_count, 2);
});

test("an appliance-classifier database failure never loses the reading", async () => {
  // Any non-null model makes classification run; then break the predictions table.
  await h.q(
    `INSERT INTO ml_models (user_id, model_version, model_type, feature_version, artifact, metrics, dataset)
     SELECT user_id, 'test-model', 'knn-v1', 'appliance-features-v1', $1::jsonb, '{}'::jsonb, '{}'::jsonb FROM breakers WHERE breaker_id = 'ing-a'`,
    [JSON.stringify({ type: "knn-v1", k: 1, min_vote_share: 0.5, unknown_distance: 3, scales: [1, 1, 1, 1], labels: ["lamp"], examples: [{ label: "lamp", session_id: "1", vector: [1.7, 1, 0, null] }] })]
  );
  await h.q(`ALTER TABLE ml_predictions RENAME TO ml_predictions_broken`);
  try {
    let last;
    for (let i = 0; i < 6; i++) last = await h.telemetry(key, { controller_id: "ing-a", sequence: 500 + i, channels: [ch(1, 50)] });
    assert.equal(last.status, 200);
    assert.equal(last.body.channels[0].result, "STORED");
    assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE sequence BETWEEN 500 AND 505 AND breaker_id = 'ing-a'`), 6);
  } finally {
    await h.q(`ALTER TABLE ml_predictions_broken RENAME TO ml_predictions`);
    await h.q(`DELETE FROM ml_models WHERE model_version = 'test-model'`);
  }
});

test("sensor-error status-only report and legacy channel-1 alias still behave as before", async () => {
  const r = await h.telemetry(key, { controller_id: "ing-a", sequence: 600, channels: [{ channel_index: 1, sensor_ok: false, reported_output_state: "OFF" }] });
  assert.equal(r.body.channels[0].result, "STATUS_ONLY");
  const legacy = await h.request("GET", "/readings/ing-a", { token: user.token });
  assert.equal(legacy.status, 200);
  assert.equal(typeof legacy.body.power, "number", "last good measurement kept");
});
