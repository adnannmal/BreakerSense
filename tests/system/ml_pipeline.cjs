const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {ROOT, backend, output} = require('./paths.cjs');
const {seedModel} = require('./seed.cjs');
const {writeReport} = require('./report.cjs');
const {startHarness} = backend('test-support/harness');
const {predictKnn} = backend('ml/classifier');

async function main() {
  const h = await startHarness({env:{ML_LIVE_INTERVAL_SECONDS:'0'}});
  try {
    const owner = await h.registerUser();
    const id = 'local-ml-pipeline';
    const key = await h.addDevice(owner.token,id);
    const trained = await seedModel(h,owner,id);
    assert.ok(trained.metrics.holdout.accuracy>=.9);
    assert.ok(trained.metrics.leave_one_session_out.accuracy>=.9);
    assert.ok(trained.metrics.open_set.unknown_detection_rate>=.8);
    const [stored] = await h.q('SELECT artifact FROM ml_models ORDER BY id DESC LIMIT 1');
    const reloaded = JSON.parse(JSON.stringify(stored.artifact));
    for (const ex of reloaded.examples) assert.deepEqual(predictKnn(stored.artifact,ex.vector),predictKnn(reloaded,ex.vector));
    const exportResult = await h.request('GET','/api/ml/dataset/export',{token:owner.token});
    assert.equal(exportResult.body.sessions.length,42);
    assert.ok(exportResult.body.sessions.every(s=>s.is_simulated));
    fs.writeFileSync(output('synthetic-dataset.json'),JSON.stringify(exportResult.body,null,2));
    let bulb = {status:'NOT_RUN',reason:'No saved measured bulb trace available'};
    const trace = process.env.BREAKERSENSE_BULB_TRACE || path.join(ROOT,'Firmware/test/fixture-loaded-bulb.log');
    if (fs.existsSync(trace)) {
      const loaded = [...fs.readFileSync(trace,'utf8').matchAll(/\[PZEM\] V=([\d.]+) A=([\d.]+) W=([\d.]+) kWh=([\d.]+) Hz=([\d.]+) PF=([\d.]+) GPIO=(ON|OFF)/g)].filter(m=>m[7]==='ON'&&Number(m[3])>2);
      assert.ok(loaded.length>=5);
      for (const m of loaded) {
        const r = await h.telemetry(key,{controller_id:id,channels:[{channel_index:1,sensor_ok:true,reported_output_state:'OFF',
          voltage_v:+m[1],current_a:+m[2],power_w:+m[3],energy_kwh:+m[4],frequency_hz:+m[5],power_factor:+m[6]}]});
        assert.equal(r.status,200);
      }
      const guess = await h.request('GET',`/api/ml/breakers/${id}/current-guess`,{token:owner.token});
      const demand = await h.request('GET',`/api/ml/breakers/${id}/prediction`,{token:owner.token});
      assert.equal(guess.body.status,'PREDICTED'); assert.equal(guess.body.appliance_label,'lamp');
      assert.equal(demand.body.status,'OK'); assert.equal(demand.body.appliance_label,'lamp');
      bulb = {status:'PASS',reading_count:loaded.length,independent_traces:1,label:'lamp',confidence:guess.body.confidence,
        confidence_method:guess.body.confidence_method,power_w:[Math.min(...loaded.map(m=>+m[3])),Math.max(...loaded.map(m=>+m[3]))],
        scope:'One real measured bulb trace replayed against a synthetic-trained model. Not a general real-world accuracy estimate.'};
    }
    const report = {status:'PASS',data_kind:'SYNTHETIC TRAINING / EVALUATION',
      scope:'Local temporary database only. No Railway writes or hardware actuation. Synthetic accuracy is not real appliance accuracy.',
      labeled_sessions:42,trained_known_sessions:36,held_out_unknown_sessions:6,metrics:trained.metrics,dataset:trained.dataset,
      model_persistence:'PASS',synthetic_default_exclusion:'PASS',dataset_export:'PASS',real_bulb_smoke:bulb};
    writeReport(report,output('ml-synthetic-report.json'));
    console.log(JSON.stringify({status:report.status,holdout_accuracy:report.metrics.holdout.accuracy,
      unknown_detection:report.metrics.open_set.unknown_detection_rate,real_bulb_smoke:bulb,report:output('ml-synthetic-report.html')},null,2));
  } finally { await h.close(); }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
