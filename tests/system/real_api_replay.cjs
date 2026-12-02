// Frozen recording-level holdouts replayed through an isolated real Express/ML API.
// Values are replayed rapidly: this does not replace physical timing/load tests.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {ROOT, backend, output} = require('./paths.cjs');
const {writeReport} = require('./report.cjs');
const {startHarness} = backend('test-support/harness');
const {runTraining} = backend('ml/train');
const {normalizeLabel} = backend('ml/sessions');
const {predictKnn} = backend('ml/classifier');
const {summarize} = backend('ml/evaluate');
function arg(name) { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; }

async function main() {
  const filename = arg('--dataset');
  if (!filename) throw Error('Usage: node tests/system/real_api_replay.cjs --dataset real-recordings.json [--unknown-labels air purifier] [--output report.json]');
  const input = JSON.parse(fs.readFileSync(path.resolve(filename), 'utf8'));
  assert.ok(Array.isArray(input.sessions), 'Dataset needs sessions');
  const sessions = input.sessions.filter(s => s.status === 'COMPLETE' && s.quality === 'OK' && s.is_simulated === false)
    .map(s => {
      const label = normalizeLabel(s.appliance_label);
      assert.ok(!label.error && s.session_id && Array.isArray(s.readings));
      return {...s, id:String(s.session_id), appliance_label:label.value};
    });
  assert.equal(new Set(sessions.map(s => s.id)).size, sessions.length, 'Duplicate recording IDs');
  let unknown = (arg('--unknown-labels') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  let training, testing, knownLabels, plan = null;
  if (arg('--split-plan')) {
    plan = JSON.parse(fs.readFileSync(path.resolve(arg('--split-plan')), 'utf8'));
    if (unknown.length) assert.deepEqual(unknown,plan.unknown_test_labels,'Unknown labels differ from frozen plan');
    unknown = plan.unknown_test_labels;
    for (const [relative,expected] of Object.entries(plan.code_sha256)) {
      assert.ok(relative.startsWith('Backend/ml/') || relative === 'Backend/routes/ml.js');
      assert.equal(createHash('sha256').update(fs.readFileSync(path.join(ROOT,relative))).digest('hex'),expected,
        `ML code changed after freeze: ${relative}`);
    }
    const trainingIds = new Set(plan.training_session_ids);
    const testingIds = new Set(plan.test_session_ids);
    assert.equal(trainingIds.size,plan.training_session_ids.length);
    assert.equal(testingIds.size,plan.test_session_ids.length);
    training = sessions.filter(s => trainingIds.has(s.id));
    testing = sessions.filter(s => testingIds.has(s.id));
    assert.equal(training.length,trainingIds.size,'Frozen training recording missing or unusable');
    assert.equal(testing.length,testingIds.size,'Validation recording missing or unusable');
    assert.ok(testing.length > 0,'Fresh validation recordings have not been assigned yet');
    for(const s of training) assert.equal(s.provenance.raw_sha256,plan.training_raw_sha256[s.id]);
    for(const s of [...training,...testing]) {
      assert.ok(Object.values(s.capture_checks).every(Boolean),'Capture checks failed');
      assert.equal(createHash('sha256').update(fs.readFileSync(s.provenance.raw_log)).digest('hex'),s.provenance.raw_sha256,
        `Raw recording changed: ${s.id}`);
    }
    for(const s of testing) assert.ok(new Date(s.started_at) > new Date(plan.frozen_at),
      `Validation was captured before freeze: ${s.id}`);
    knownLabels = [...new Set(training.map(s=>s.appliance_label))].sort();
    assert.ok(training.every(s=>!unknown.includes(s.appliance_label)));
  } else {
    const reference = runTraining(sessions, {seed:42, unknownTestLabels:unknown});
    const holdoutIds = new Set(reference.metrics.split.test_session_ids);
    knownLabels = reference.dataset.labels;
    training = sessions.filter(s => knownLabels.includes(s.appliance_label) && !holdoutIds.has(s.id));
    testing = sessions.filter(s => holdoutIds.has(s.id) || unknown.includes(s.appliance_label));
  }
  for (const label of knownLabels) assert.ok(training.filter(s => s.appliance_label === label).length >= 2,
    `Need at least two non-holdout recordings for API training: ${label}`);
  assert.ok(testing.every(s => !training.some(t => t.id === s.id)), 'Holdout leakage');
  const h = await startHarness({env:{ML_LIVE_INTERVAL_SECONDS:'0'}});
  try {
    const owner = await h.registerUser();
    const id = 'real-recording-api-replay';
    const key = await h.addDevice(owner.token, id);
    const apiTrainingIds = [];
    for (const s of training) {
      for (const r of s.readings) await h.q(
        `INSERT INTO readings_log(device_id,breaker_id,channel_number,voltage,current,power,power_factor,frequency,created_at)
         VALUES($1,$1,1,$2,$3,$4,$5,$6,$7)`,
        [id,r.voltage,r.current,r.power,r.power_factor,r.frequency,new Date(r.recorded_at)]);
      const times = s.readings.map(r => new Date(r.recorded_at).getTime());
      const saved = await h.request('POST','/api/ml/sessions',{token:owner.token,body:{breaker_id:id,
        appliance_label:s.appliance_label, started_at:new Date(Math.min(...times)-1).toISOString(),
        ended_at:new Date(Math.max(...times)+1).toISOString(), is_simulated:false,
        notes:`Local replay training source ${s.id}`}});
      assert.equal(saved.status,201,JSON.stringify(saved.body));
      assert.equal(saved.body.quality,'OK');
      apiTrainingIds.push(String(saved.body.session_id));
    }
    const trained = await h.request('POST','/api/ml/train',{token:owner.token,body:{seed:42}});
    assert.equal(trained.status,201,JSON.stringify(trained.body));
    const [stored] = await h.q('SELECT artifact FROM ml_models ORDER BY id DESC LIMIT 1');
    assert.equal(stored.artifact.examples.length,training.length);
    assert.ok(stored.artifact.examples.every(e => apiTrainingIds.includes(String(e.session_id))));
    const reloaded = JSON.parse(JSON.stringify(stored.artifact));
    for (const e of reloaded.examples) assert.deepEqual(predictKnn(stored.artifact,e.vector),predictKnn(reloaded,e.vector));
    const exported = await h.request('GET','/api/ml/dataset/export',{token:owner.token});
    assert.equal(exported.status,200);
    assert.equal(exported.body.sessions.length,training.length);
    assert.ok(exported.body.sessions.every(s => s.is_simulated === false));
    const cases = [];
    for (const s of testing) {
      await h.q('DELETE FROM readings_log WHERE breaker_id=$1',[id]);
      await h.q('DELETE FROM ml_predictions WHERE breaker_id=$1',[id]);
      const lastOn = s.readings.findLastIndex(r => r.reported_gpio === 'ON' && Number(r.power) >= 2);
      assert.ok(lastOn >= 0, 'Replay requires a recorded GPIO-ON phase');
      const rows = s.readings.slice(0,lastOn+1);
      for (const r of rows) {
        const received = await h.telemetry(key,{controller_id:id,channels:[{channel_index:1,sensor_ok:true,
          reported_output_state:r.reported_gpio,voltage_v:r.voltage,current_a:r.current,power_w:r.power,
          energy_kwh:r.energy_kwh,frequency_hz:r.frequency,power_factor:r.power_factor}]});
        assert.equal(received.status,200,JSON.stringify(received.body));
      }
      const demand = await h.request('GET',`/api/ml/breakers/${id}/prediction`,{token:owner.token});
      const current = await h.request('GET',`/api/ml/breakers/${id}/current-guess`,{token:owner.token});
      assert.equal(demand.status,200); assert.equal(current.status,200);
      if (demand.body.status === 'OK') {
        assert.ok(['PREDICTED','UNKNOWN'].includes(current.body.status), JSON.stringify(current.body));
        assert.equal(current.body.appliance_label,demand.body.appliance_label);
      }
      cases.push({session_id:s.id,actual:s.appliance_label,held_out_unknown:unknown.includes(s.appliance_label),
        predicted:demand.body.status === 'OK' && !demand.body.is_unknown ? demand.body.appliance_label : null,
        explicit_unknown:demand.body.status === 'OK' && demand.body.is_unknown === true,
        api_status:demand.body.status,reason:demand.body.reason??null,unknown_reason:demand.body.unknown_reason??null,
        closest_match:demand.body.closest_match??null,features:demand.body.features??null,current_guess_status:current.body.status,
        confidence:demand.body.confidence??null,confidence_method:demand.body.confidence_method??null,replayed_readings:rows.length});
    }
    const knownCases = cases.filter(c => !c.held_out_unknown);
    const unknownCases = cases.filter(c => c.held_out_unknown);
    const notReady = cases.filter(c => c.api_status !== 'OK');
    const missedUnknown = {};
    for (const c of unknownCases) if(c.predicted) missedUnknown[c.predicted]=(missedUnknown[c.predicted]||0)+1;
    const report = {status:'EVALUATED',data_kind:'USER-LABELED REAL RECORDINGS / LOCAL API REPLAY',
      validation_kind:plan?'FRESH POST-FIX VALIDATION; training IDs and ML code frozen before capture':
        process.argv.includes('--development-data')?'DEVELOPMENT REGRESSION; cases informed a fix, not new validation':'Recording-session holdouts',
      frozen_at:plan?.frozen_at??null,
      scope:'Frozen recording-session holdouts, never imported into labeled training sessions. Real Express, telemetry, session, training, model persistence, prediction and current-guess APIs against disposable local PGlite. Rapid value replay; no Railway writes or hardware actuation; not a real-time hardware test.',
      training_original_session_ids:training.map(s=>s.id),test_original_session_ids:testing.map(s=>s.id),
      recording_leakage:'NONE',model_persistence:'PASS',training_export:'PASS',
      metrics:{holdout:summarize(knownCases,knownLabels),holdout_predictions:knownCases,
        open_set:unknownCases.length?{n:unknownCases.length,unknown_detection_rate:unknownCases.filter(c=>c.explicit_unknown).length/unknownCases.length,
          not_ready:unknownCases.filter(c=>c.api_status!=='OK').length,misclassified_as:missedUnknown}:null},
      cases,warnings:[`Only ${knownCases.length} held-out known recordings; preliminary same-fixture evaluation.`,
        ...(notReady.length?[`${notReady.length} cases were not ready for prediction; counted as unsuccessful known classifications, not successful unknown rejections.`]:[])]};
    const target = path.resolve(arg('--output') || output('ml-real-api-report.json'));
    writeReport(report,target);
    console.log(JSON.stringify({status:report.status,training_sessions:training.length,test_sessions:testing.length,
      api_accuracy:report.metrics.holdout.accuracy,api_macro_f1:report.metrics.holdout.macro_f1,
      unknown_detection:report.metrics.open_set?.unknown_detection_rate??null,not_ready:notReady.length,report:target},null,2));
  } finally { await h.close(); }
}
main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
