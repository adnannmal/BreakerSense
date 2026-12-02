// Live appliance guesses on incoming readings + the high-power alert.
// The model is trained on SYNTHETIC sessions (is_simulated) — this tests the pipeline, not accuracy.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");
const { generateSession } = require("../../ml/synthetic");
const { mulberry32 } = require("../../ml/stats");
const { powerAlertText } = require("../../services/ingest");

let h, user, key;
const B = "live-ctrl";

async function insertRun(name, start, rng) {
  const rows = generateSession(name, rng, { startMs: start });
  for (const r of rows) {
    await h.q(
      `INSERT INTO readings_log (device_id, breaker_id, channel_number, voltage, current, power, power_factor, frequency, created_at)
       VALUES ($1, $1, 1, $2, $3, $4, $5, $6, $7)`,
      [B, r.voltage, r.current, r.power, r.power_factor, r.frequency, new Date(r.recorded_at)]
    );
  }
  return [new Date(start - 1000).toISOString(), new Date(new Date(rows.at(-1).recorded_at).getTime() + 1000).toISOString()];
}

const reading = (power, extra = {}) =>
  h.sendReading(key, { device_id: B, voltage: 120, current: Math.round((power / 120) * 1000) / 1000, power, power_factor: power > 1 ? 1.0 : null, ...extra });
const idle = async (n = 4) => { for (let i = 0; i < n; i++) await reading(0.1); };
const load = async (w, n = 6) => { for (let i = 0; i < n; i++) await reading(w + (i % 2)); };
const count = async (sql, params) => (await h.q(sql, params))[0].n;
const guess = () => h.request("GET", `/api/ml/breakers/${B}/current-guess`, { token: user.token });
const openPowerAlerts = () => count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = $1 AND metric = 'power' AND resolved = FALSE`, [B]);
const allPowerAlerts = () => count(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = $1 AND metric = 'power'`, [B]);

before(async () => {
  h = await startHarness({ env: { ML_LIVE_INTERVAL_SECONDS: "0" } });
  user = await h.registerUser();
  key = await h.addDevice(user.token, B);
  const rng = mulberry32(5);
  let t = Date.now() - 5 * 3600 * 1000;
  for (const name of ["kettle", "fan", "lamp", "charger"]) {
    for (let i = 0; i < 6; i++) {
      const [from, to] = await insertRun(name, t, rng);
      const r = await h.request("POST", "/api/ml/sessions", { token: user.token, body: { breaker_id: B, appliance_label: name, started_at: from, ended_at: to, is_simulated: true } });
      assert.equal(r.status, 201);
      t += 3 * 60 * 1000;
    }
  }
  const tr = await h.request("POST", "/api/ml/train", { token: user.token, body: { include_simulated: true } });
  assert.equal(tr.status, 201, JSON.stringify(tr.body));
  await h.q(`DELETE FROM readings_log WHERE breaker_id = $1`, [B]); // only live readings from here on
});
after(async () => h && h.close());

test("every incoming reading is classified and the guess is saved with its confidence", async () => {
  await idle();
  await load(1452);
  const saved = await h.q(`SELECT appliance_label, confidence, is_unknown, source, power_w, measured_at FROM ml_predictions WHERE breaker_id = $1 AND source = 'live' ORDER BY id`, [B]);
  assert.ok(saved.length >= 1, "at least one live guess saved");
  const last = saved.at(-1);
  assert.equal(last.appliance_label, "kettle");
  assert.equal(last.is_unknown, false);
  assert.ok(last.confidence > 0 && last.confidence <= 1);
  assert.ok(last.power_w > 1400);
  assert.ok(last.measured_at);
  // no guess was made from the mixed idle+on window right after switch-on
  assert.ok(saved.every((s) => s.appliance_label === "kettle"), JSON.stringify(saved));
});

test("current-guess returns the live guess with freshness and its meaning", async () => {
  const g = await guess();
  assert.equal(g.status, 200);
  assert.equal(g.body.status, "PREDICTED");
  assert.equal(g.body.appliance_label, "kettle");
  assert.ok(g.body.confidence > 0);
  assert.match(g.body.confidence_method, /not a probability/);
  assert.ok(g.body.age_seconds <= 5);
  assert.equal(g.body.guess.source, "live");
  assert.ok(g.body.reading.power_w > 1400);
  assert.ok(g.body.model_version);

  const list = await h.request("GET", `/api/ml/breakers/${B}/predictions?limit=3`, { token: user.token });
  assert.equal(list.status, 200);
  assert.ok(list.body.predictions.length >= 1);
  assert.equal(list.body.predictions[0].appliance_label, "kettle");
});

test("v1 telemetry is classified live too", async () => {
  await h.q(`DELETE FROM ml_predictions WHERE breaker_id = $1`, [B]);
  for (let i = 0; i < 6; i++) {
    await h.telemetry(key, { controller_id: B, channels: [{ channel_index: 1, voltage_v: 120, current_a: 0.5, power_w: 60 + (i % 2) * 0.2, power_factor: 0.99, sensor_ok: true }] });
  }
  const g = await guess();
  assert.equal(g.body.status, "PREDICTED");
  assert.equal(g.body.appliance_label, "lamp");
});

test("unrecognized load -> UNKNOWN; idle -> NO_LOAD; stale -> NO_RECENT_DATA", async () => {
  await load(330, 6);
  const u = await guess();
  assert.equal(u.body.status, "UNKNOWN");
  assert.equal(u.body.appliance_label, "Unknown");

  await idle(3);
  assert.equal((await guess()).body.status, "NO_LOAD");

  await h.q(`UPDATE breaker_latest SET measured_at = NOW() - INTERVAL '5 minutes' WHERE breaker_id = $1`, [B]);
  assert.equal((await guess()).body.status, "NO_RECENT_DATA");
});

test("throttle: same load is not re-classified inside the interval, a changed load is", async () => {
  process.env.ML_LIVE_INTERVAL_SECONDS = "60";
  try {
    await h.q(`DELETE FROM ml_predictions WHERE breaker_id = $1`, [B]);
    await idle();
    await load(1452, 8);
    assert.equal(await count(`SELECT COUNT(*)::int n FROM ml_predictions WHERE breaker_id = $1`, [B]), 1);
    await load(60, 6); // kettle -> lamp: power changed a lot, so classify again
    const labels = (await h.q(`SELECT appliance_label FROM ml_predictions WHERE breaker_id = $1 ORDER BY id`, [B])).map((r) => r.appliance_label);
    assert.deepEqual(labels, ["kettle", "lamp"]);
  } finally {
    process.env.ML_LIVE_INTERVAL_SECONDS = "0";
  }
});

test("current-guess: WAITING when a load is on but nothing was classified; LEARNING without a model; isolation", async () => {
  process.env.ML_LIVE_DISABLED = "true";
  try {
    await h.q(`DELETE FROM ml_predictions WHERE breaker_id = $1`, [B]);
    await load(1452, 3);
    assert.equal((await guess()).body.status, "WAITING");
  } finally {
    delete process.env.ML_LIVE_DISABLED;
  }
  const other = await h.registerUser();
  assert.equal((await h.request("GET", `/api/ml/breakers/${B}/current-guess`, { token: other.token })).status, 404);
  assert.equal((await h.request("GET", `/api/ml/breakers/${B}/predictions`, { token: other.token })).status, 404);
  await h.addDevice(other.token, "other-live");
  assert.equal((await h.request("GET", `/api/ml/breakers/other-live/current-guess`, { token: other.token })).body.status, "LEARNING");
});

test("high-power alert names the likely appliance, never duplicates, uses hysteresis and cooldown", async () => {
  const p = await h.request("PATCH", `/api/breakers/${B}`, { token: user.token, body: { name: "Kitchen", thresholds: { power_threshold: 1200 } } });
  assert.equal(p.status, 200);
  await h.q(`DELETE FROM alerts WHERE breaker_id = $1`, [B]);

  await idle();
  await load(1452, 6);
  const [a] = await h.q(`SELECT * FROM alerts WHERE breaker_id = $1 AND metric = 'power'`, [B]);
  assert.equal(a.occurrence_count, 1);
  assert.match(a.message, /^Likely kettle \(\d{1,3}% match\) is drawing 1,45\d W on Kitchen, over the 1,200 W limit\.$/, a.message);
  assert.equal(a.title, "Power above threshold");
  assert.equal(a.appliance_label, "kettle");
  assert.ok(a.appliance_confidence > 0);
  assert.equal(a.threshold_value, 1200);
  assert.equal(a.severity, "High"); // >= 1.2 x limit

  await load(1460, 5);
  assert.equal(await allPowerAlerts(), 1, "still above limit -> same alert, no duplicates");

  await load(1180, 4); // below limit but inside the 5% hysteresis band (reset at 1140 W)
  assert.equal(await openPowerAlerts(), 1, "not resolved inside the hysteresis band");

  await load(1000, 4);
  assert.equal(await openPowerAlerts(), 0, "resolved below the reset level");
  const [resolved] = await h.q(`SELECT resolved_at FROM alerts WHERE breaker_id = $1 AND metric = 'power'`, [B]);
  assert.ok(resolved.resolved_at);

  await load(1452, 4); // trips again within the 5-minute cooldown -> same row reopened
  assert.equal(await allPowerAlerts(), 1);
  assert.equal(await openPowerAlerts(), 1);
  const [reopened] = await h.q(`SELECT occurrence_count FROM alerts WHERE breaker_id = $1 AND metric = 'power'`, [B]);
  assert.equal(reopened.occurrence_count, 2);

  await load(1000, 4);
  await h.q(`UPDATE alerts SET resolved_at = NOW() - INTERVAL '10 minutes' WHERE breaker_id = $1 AND metric = 'power'`, [B]);
  await load(1452, 4); // after the cooldown -> a new incident
  assert.equal(await allPowerAlerts(), 2);
  assert.equal(await openPowerAlerts(), 1);

  const legacy = await h.request("GET", "/alerts", { token: user.token });
  assert.ok(legacy.body.some((x) => x.metric === "power" && x.breaker_id === B), "visible through the existing alerts API");
});

test("unrecognized appliance, no threshold, and a broken model never block the reading", async () => {
  await h.q(`DELETE FROM alerts WHERE breaker_id = $1`, [B]);
  await idle(6); // reset to an idle circuit
  await load(2600, 6); // ~2.6 kW added: unlike any trained appliance
  const [a] = await h.q(`SELECT message, appliance_label FROM alerts WHERE breaker_id = $1 AND metric = 'power' AND resolved = FALSE`, [B]);
  assert.match(a.message, /^Kitchen is drawing 2,60\d W, over the 1,200 W limit \(appliance not recognized\)\.$/, a.message);
  assert.equal(a.appliance_label, null);

  // corrupt the model: classification throws internally, but readings are still stored and alerting still works
  await h.q(`UPDATE ml_models SET artifact = '{}'::jsonb WHERE user_id = (SELECT user_id FROM breakers WHERE breaker_id = $1)`, [B]);
  const before = await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = $1`, [B]);
  const r = await reading(2610);
  assert.equal(r.status, 200);
  assert.equal(await count(`SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id = $1`, [B]), before + 1);

  // threshold off -> no power alerts
  await h.request("PATCH", `/api/breakers/${B}`, { token: user.token, body: { thresholds: { power_threshold: null } } });
  await h.q(`DELETE FROM alerts WHERE breaker_id = $1`, [B]);
  await load(5000, 3);
  assert.equal(await allPowerAlerts(), 0);
});

test("alert text formatting", () => {
  const b = { name: "Garage", breaker_id: "x" };
  assert.equal(
    powerAlertText(b, 1450.4, 1200, { appliance_label: "space heater", confidence: 0.87, is_unknown: false }),
    "Likely space heater (87% match) is drawing 1,450 W on Garage, over the 1,200 W limit."
  );
  assert.equal(powerAlertText(b, 1450, 1200, { appliance_label: null, confidence: 0.4, is_unknown: true }), "Garage is drawing 1,450 W, over the 1,200 W limit (appliance not recognized).");
  assert.equal(powerAlertText(b, 1450, 1200, null), "Garage is drawing 1,450 W, over the 1,200 W limit (appliance not recognized).");
});
