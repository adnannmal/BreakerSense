// Every training recording created here is explicitly marked simulated.
const assert = require('node:assert/strict');
const {backend} = require('./paths.cjs');
const {generateSession, PROFILES} = backend('ml/synthetic');
const {mulberry32} = backend('ml/stats');
const KNOWN = ['lamp', 'charger', 'fan', 'kettle', 'heater', 'microwave'];

async function seedModel(h, owner, id) {
  const rng = mulberry32(1729);
  PROFILES['mystery load'] = {power_w:330, power_factor:.67, noise:.025, spike:1};
  let time = Date.now() - 6*3600000;
  try {
    for (const name of [...KNOWN, 'mystery load']) {
      for (let run=0; run<6; run++) {
        const rows = generateSession(name, rng, {startMs:time});
        for (const row of rows) await h.q(
          `INSERT INTO readings_log(device_id,breaker_id,channel_number,voltage,current,power,power_factor,frequency,created_at)
           VALUES($1,$1,1,$2,$3,$4,$5,$6,$7)`,
          [id,row.voltage,row.current,row.power,row.power_factor,row.frequency,new Date(row.recorded_at)]);
        const labeled = await h.request('POST','/api/ml/sessions',{token:owner.token,body:{
          breaker_id:id,appliance_label:name,started_at:new Date(time-1000).toISOString(),
          ended_at:new Date(new Date(rows.at(-1).recorded_at).getTime()+1000).toISOString(),is_simulated:true}});
        assert.equal(labeled.status,201);
        assert.equal(labeled.body.quality,'OK');
        time += 180000;
      }
    }
    const refused = await h.request('POST','/api/ml/train',{token:owner.token,body:{}});
    assert.equal(refused.status,422,'Synthetic sessions must be excluded by default');
    const trained = await h.request('POST','/api/ml/train',{token:owner.token,body:{
      include_simulated:true, unknown_test_labels:['mystery load'], seed:42}});
    assert.equal(trained.status,201);
    assert.equal(trained.body.dataset.sessions_used,36);
    await h.q('DELETE FROM readings_log WHERE breaker_id=$1',[id]);
    return trained.body;
  } finally { delete PROFILES['mystery load']; }
}
module.exports = {seedModel, KNOWN};
