const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startHarness}=require('../../test-support/harness');
const {importReferences}=require('../../ml/importReferences');
const {trainKnn}=require('../../ml/classifier');
const catalog=require('../../data/appliance-reference-tracebase.json');
let h,user,other,key;
const breaker='reference-fixture';
before(async()=>{h=await startHarness();user=await h.registerUser();other=await h.registerUser();key=await h.addDevice(user.token,breaker);});
after(async()=>{if(h)await h.close();});
test('migration/import are repeatable and do not create or replace user training records',async()=>{
  assert.equal((await h.q('SELECT COUNT(*)::int n FROM ml_appliance_references'))[0].n,catalog.signatures.length,'startup migration seeds the packaged catalogue');
  await importReferences(h.pool,catalog);await importReferences(h.pool,catalog);await h.runMigrations();
  assert.equal((await h.q('SELECT COUNT(*)::int n FROM ml_appliance_references'))[0].n,catalog.signatures.length);
  for(const table of ['ml_models','ml_learning_sessions','ml_session_readings'])assert.equal((await h.q(`SELECT COUNT(*)::int n FROM ${table}`))[0].n,0);
  const modified=structuredClone(catalog);modified.signatures[0].appliance_label='changed under same key';
  await assert.rejects(()=>importReferences(h.pool,modified),/new versioned source key/);
  assert.equal((await h.q('SELECT COUNT(*)::int n FROM ml_appliance_references'))[0].n,catalog.signatures.length);
});
test('authenticated power lookup returns source-backed candidates and validates input',async()=>{
  assert.equal((await h.request('GET','/api/ml/appliance-references?power_w=63')).status,401);
  for(const p of ['','NaN','-1','10001'])assert.equal((await h.request('GET',`/api/ml/appliance-references?power_w=${p}`,{token:user.token})).status,400);
  const r=await h.request('GET','/api/ml/appliance-references?power_w=63',{token:user.token});
  assert.equal(r.status,200);assert.ok(r.body.candidates.length>0);assert.equal(r.body.confidence,null);
  assert.ok(r.body.candidates.every(c=>c.reference.blob_sha&&c.reference.license==='ODbL-1.0'));
});
test('reference guesses work before training, respect ownership, and suppress sensor faults/no load',async()=>{
  await h.sendReading(key,{device_id:breaker,power:63,voltage:120,current:.525,power_factor:1});
  await h.q('DELETE FROM readings_log WHERE breaker_id=$1',[breaker]);
  for(let i=0;i<8;i++)await h.q(`INSERT INTO readings_log (device_id,breaker_id,channel_number,power,voltage,current,power_factor,created_at)
    VALUES ($1,$1,1,63,120,.525,1,$2)`,[breaker,new Date(Date.now()-(7-i)*3000)]);
  const route=`/api/ml/breakers/${breaker}/reference-guess`;
  const r=await h.request('GET',route,{token:user.token});assert.equal(r.status,200);assert.equal(r.body.status,'OK');assert.equal(r.body.appliance_label,null);assert.ok(r.body.reference_evidence.candidates.length);
  assert.equal((await h.request('GET',route,{token:other.token})).status,404);
  assert.equal((await h.request('GET',`/api/ml/breakers/${breaker}/prediction`,{token:user.token})).body.status,'LEARNING');
  await h.q("UPDATE breakers SET sensor_status='error' WHERE breaker_id=$1",[breaker]);
  const fault=await h.request('GET',route,{token:user.token});assert.equal(fault.body.reason,'SENSOR_FAULT');assert.equal(fault.body.reference_evidence,undefined);
  await h.q("UPDATE breakers SET sensor_status='ok' WHERE breaker_id=$1",[breaker]);
  await h.q('UPDATE readings_log SET power=0 WHERE breaker_id=$1',[breaker]);
  assert.equal((await h.request('GET',route,{token:user.token})).body.status,'NO_LOAD');
  await h.q('UPDATE readings_log SET power=63, created_at=created_at-INTERVAL \'61 seconds\' WHERE breaker_id=$1',[breaker]);
  assert.equal((await h.request('GET',route,{token:user.token})).body.status,'NO_RECENT_DATA');
  await h.q('UPDATE readings_log SET created_at=created_at+INTERVAL \'61 seconds\' WHERE breaker_id=$1',[breaker]);
});
test('trained prediction and saved history retain separate reference evidence without relabeling',async()=>{
  const artifact=trainKnn([1,2,3].map(i=>({label:'private test lamp',session_id:i,vector:[Math.log10(63),1,0,null]})));
  await h.q(`INSERT INTO ml_models (user_id,model_version,model_type,feature_version,artifact,metrics,dataset)
    VALUES ((SELECT id FROM users WHERE username=$1),'test-private-fixture-only','knn-v1','appliance-features-v1',$2::jsonb,'{}','{}')`,[user.email,JSON.stringify(artifact)]);
  const r=await h.request('GET',`/api/ml/breakers/${breaker}/prediction`,{token:user.token});
  assert.equal(r.status,200);assert.equal(r.body.appliance_label,'private test lamp');assert.ok(r.body.reference_evidence.candidates.length);
  const saved=(await h.q('SELECT reference_evidence FROM ml_predictions WHERE breaker_id=$1 ORDER BY id DESC LIMIT 1',[breaker]))[0];
  assert.deepEqual(saved.reference_evidence,r.body.reference_evidence);
  const history=await h.request('GET',`/api/ml/breakers/${breaker}/predictions`,{token:user.token});
  assert.deepEqual(history.body.predictions[0].reference_evidence,r.body.reference_evidence);
  const current=await h.request('GET',`/api/ml/breakers/${breaker}/current-guess`,{token:user.token});
  assert.equal(current.body.appliance_label,'private test lamp');
  assert.deepEqual(current.body.reference_evidence,r.body.reference_evidence);
  assert.deepEqual(current.body.guess.reference_evidence,r.body.reference_evidence);
  assert.equal((await h.q('SELECT COUNT(*)::int n FROM ml_models'))[0].n,1);
});
