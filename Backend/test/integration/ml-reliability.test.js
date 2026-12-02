// Local integration regressions for live prediction freshness and alert updates.
// Synthetic examples test application behavior, not real appliance accuracy.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('../../test-support/harness');
const { trainKnn } = require('../../ml/classifier');
const { extractApplianceEvent, toVector } = require('../../ml/features');

let h, owner;
let serial = 0;
before(async () => {
  h = await startHarness({ env: { ML_LIVE_INTERVAL_SECONDS: '15', ML_LIVE_DISABLED: 'false' } });
  owner = await h.registerUser();
});
after(async () => { if (h) await h.close(); });

async function device() {
  const id = `ml-reliability-${++serial}`;
  const key = await h.addDevice(owner.token, id);
  return { id, key };
}
async function send(d, watts, { fault = false } = {}) {
  const channels = fault ? [{ channel_index: 1, sensor_ok: false, reported_output_state: 'OFF' }]
    : [{ channel_index: 1, sensor_ok: true, voltage_v: 120, current_a: watts / 120,
         power_w: watts, power_factor: 1, reported_output_state: 'OFF' }];
  const r = await h.telemetry(d.key, { controller_id: d.id, channels });
  assert.equal(r.status, 200);
  return r;
}
async function model(label = 'lamp') {
  const rows = Array.from({ length: 8 }, (_, i) => ({ created_at: new Date(Date.now() - (8-i)*3000),
    voltage: 120, current: .5, power: 60, power_factor: 1 }));
  const ev = extractApplianceEvent(rows);
  assert.equal(ev.ok, true);
  const artifact = trainKnn([1,2,3].map(n => ({ label, session_id: `${label}-${n}`, vector: toVector(ev.features) })));
  const [{ user_id: userId }] = await h.q('SELECT user_id FROM devices WHERE device_id = $1', ['ml-reliability-1']);
  const [saved] = await h.q(`INSERT INTO ml_models(user_id, model_version, model_type, feature_version, artifact, metrics, dataset)
    VALUES($1,$2,'knn-v1','appliance-features-v1',$3::jsonb,'{}','{"is_simulated":true}') RETURNING *`,
    [userId, `reliability-${label}-${serial}-${Date.now()}`, JSON.stringify(artifact)]);
  return saved;
}
const guess = d => h.request('GET', `/api/ml/breakers/${d.id}/current-guess`, { token: owner.token });
async function readyLamp(d) {
  for (let i = 0; i < 7; ++i) await send(d, 60);
  const r = await guess(d);
  assert.equal(r.body.status, 'PREDICTED');
  return r;
}

test('current guess waits when the load changes before a new prediction is possible', async () => {
  const d = await device();
  await model();
  await readyLamp(d);
  await send(d, 1450);
  const r = await guess(d);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'WAITING');
  assert.equal(r.body.appliance_label, null);
  assert.equal(r.body.guess, null);
  assert.equal(Number(r.body.reading.power_w), 1450);
});

test('a new model invalidates the old cached guess and is used on the next reading', async () => {
  const d = await device();
  await model();
  await readyLamp(d);
  const replacement = await model('replacement-lamp');
  const stale = await guess(d);
  assert.equal(stale.body.status, 'WAITING');
  assert.equal(stale.body.guess, null);
  await send(d, 60);
  const fresh = await guess(d);
  assert.equal(fresh.body.status, 'PREDICTED');
  assert.equal(fresh.body.appliance_label, 'replacement-lamp');
  assert.equal(fresh.body.model_version, replacement.model_version);
});

test('sensor-error heartbeats suppress current and on-demand predictions without losing the last good reading', async () => {
  const d = await device();
  await model();
  await readyLamp(d);
  const [before] = await h.q('SELECT COUNT(*)::int n FROM ml_predictions WHERE breaker_id=$1', [d.id]);
  await send(d, 0, { fault: true });
  const current = await guess(d);
  const requested = await h.request('GET', `/api/ml/breakers/${d.id}/prediction`, { token: owner.token });
  assert.equal(current.body.status, 'NO_RECENT_DATA');
  assert.equal(requested.body.status, 'NO_RECENT_DATA');
  assert.equal(current.body.appliance_label, null);
  const [after] = await h.q('SELECT COUNT(*)::int n FROM ml_predictions WHERE breaker_id=$1', [d.id]);
  assert.equal(after.n, before.n);
  const [last] = await h.q('SELECT power FROM breaker_latest WHERE breaker_id=$1', [d.id]);
  assert.equal(Number(last.power), 60);
  await send(d, 60);
  assert.equal((await guess(d)).body.status, 'PREDICTED');
});

test('an offline sensor cannot produce an on-demand prediction from its retained readings', async () => {
  const d = await device();
  await model();
  await readyLamp(d);
  await h.q("UPDATE breakers SET sensor_status='offline' WHERE breaker_id=$1", [d.id]);
  const current = await guess(d);
  const prediction = await h.request('GET', `/api/ml/breakers/${d.id}/prediction`, { token: owner.token });
  assert.equal(current.body.status, 'NO_RECENT_DATA');
  assert.equal(prediction.body.status, 'NO_RECENT_DATA');
});

async function thresholdDevice() {
  const d = await device();
  const r = await h.request('PATCH', `/api/breakers/${d.id}`, { token: owner.token, body: { thresholds: { power_threshold: 1200 } } });
  assert.equal(r.status, 200);
  return d;
}
const openAlerts = d => h.q("SELECT * FROM alerts WHERE breaker_id=$1 AND metric='power' AND resolved=false", [d.id]);

test('one open power alert escalates its severity and refreshes its message as power rises', async () => {
  const d = await thresholdDevice();
  for (let i=0; i<3; ++i) await send(d, 1201);
  const [initial] = await openAlerts(d);
  assert.equal(initial.severity, 'Medium');
  await send(d, 2000);
  const alerts = await openAlerts(d);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].id, initial.id);
  assert.equal(alerts[0].severity, 'High');
  assert.equal(Number(alerts[0].observed_value), 2000);
  assert.match(alerts[0].message, /2,000 W/);
});

test('a high-severity incident retains its peak severity while its current-power message updates', async () => {
  const d = await thresholdDevice();
  for (let i=0; i<3; ++i) await send(d, 2000);
  const [initial] = await openAlerts(d);
  await send(d, 1300);
  const [later] = await openAlerts(d);
  assert.equal(later.id, initial.id);
  assert.equal(later.severity, 'High');
  assert.equal(Number(later.observed_value), 2000);
  assert.match(later.message, /1,300 W/);
});

test('an open alert drops a previous appliance label when the new load is not recognized', async () => {
  const d = await thresholdDevice();
  for (let i=0; i<3; ++i) await send(d, 1201);
  await h.q("UPDATE alerts SET appliance_label='old appliance', appliance_confidence=.99, message='Old appliance message' WHERE breaker_id=$1 AND metric='power' AND resolved=false", [d.id]);
  await send(d, 2000);
  const [current] = await openAlerts(d);
  assert.equal(current.appliance_label, null);
  assert.equal(current.appliance_confidence, null);
  assert.match(current.message, /appliance not recognized/);
});
