// Actual firmware encoder fixtures through Darren's live ML/alert pipeline, localhost only.
// This verifies integration with synthetic measurements, not real appliance accuracy.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
async function main() {
  const backend = path.resolve(process.argv[2]);
  const fixture = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const { startHarness } = require(path.join(backend, 'test-support/harness'));
  const { trainKnn } = require(path.join(backend, 'ml/classifier'));
  const { extractApplianceEvent, toVector, FEATURE_VERSION } = require(path.join(backend, 'ml/features'));
  const h = await startHarness({ env: { ML_LIVE_INTERVAL_SECONDS: '0', ML_LIVE_DISABLED: 'false' } });
  try {
    const owner = await h.registerUser();
    const id = 'firmware-live-ml-test';
    const key = await h.addDevice(owner.token, id);
    const uid = (await h.q('SELECT user_id FROM devices WHERE device_id=$1', [id]))[0].user_id;
    const ch = fixture.valid.channels[0];
    const ev = extractApplianceEvent(Array.from({ length: 8 }, (_, i) => ({
      recorded_at: new Date(Date.now() - (8 - i) * 3000).toISOString(),
      voltage: ch.voltage_v, current: ch.current_a, power: ch.power_w, power_factor: ch.power_factor,
    })));
    assert.equal(ev.ok, true);
    const artifact = trainKnn([1,2,3].map(n => ({ label: 'synthetic-lamp', session_id: String(n), vector: toVector(ev.features) })));
    await h.q(`INSERT INTO ml_models(user_id, model_version, model_type, feature_version, artifact, metrics, dataset)
      VALUES($1, 'firmware-contract-v1', 'knn-v1', $2, $3::jsonb, '{}', '{"is_simulated":true}')`,
      [uid, FEATURE_VERSION, JSON.stringify(artifact)]);
    const threshold = await h.request('PATCH', `/api/breakers/${id}`, { token: owner.token,
      body: { thresholds: { power_threshold: 40 } } });
    assert.equal(threshold.status, 200);
    const send = body => h.telemetry(key, { ...body, controller_id: id });
    for (let i = 0; i < 8; i++) {
      const r = await send({ ...fixture.valid, sequence: 2000 + i });
      assert.equal(r.status, 200);
      assert.equal(r.body.channels[0].result, 'STORED');
    }
    const guess = await h.request('GET', `/api/ml/breakers/${id}/current-guess`, { token: owner.token });
    assert.equal(guess.status, 200);
    assert.equal(guess.body.status, 'PREDICTED');
    assert.equal(guess.body.appliance_label, 'synthetic-lamp');
    const [alert] = await h.q(`SELECT severity, appliance_label FROM alerts WHERE breaker_id=$1 AND metric='power' AND resolved=false`, [id]);
    assert.equal(alert.severity, 'High');
    assert.equal(alert.appliance_label, 'synthetic-lamp');
    const [before] = await h.q('SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id=$1', [id]);
    const [predictions] = await h.q('SELECT COUNT(*)::int n FROM ml_predictions WHERE breaker_id=$1', [id]);
    const fail = await send({ ...fixture.fault, sequence: 2008 });
    assert.equal(fail.status, 200);
    assert.equal(fail.body.channels[0].result, 'STATUS_ONLY');
    const [after] = await h.q('SELECT COUNT(*)::int n FROM readings_log WHERE breaker_id=$1', [id]);
    const [afterPredictions] = await h.q('SELECT COUNT(*)::int n FROM ml_predictions WHERE breaker_id=$1', [id]);
    assert.equal(after.n, before.n);
    assert.equal(afterPredictions.n, predictions.n);
    const [latest] = await h.q('SELECT power, apparent_power FROM breaker_latest WHERE breaker_id=$1', [id]);
    assert.equal(Number(latest.power), ch.power_w);
    assert.equal(Number(latest.apparent_power), ch.apparent_power_va);
    const [health] = await h.q('SELECT sensor_status FROM breakers WHERE breaker_id=$1', [id]);
    assert.equal(health.sensor_status, 'error');
    console.log('PASS: exact firmware packets trigger live classification and high-power alerts; sensor-fault heartbeat preserves measurements and creates no ML prediction. Synthetic integration data only.');
  } finally { await h.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
