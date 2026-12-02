// Generated firmware packets go only to a disposable local backend/database.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {startHarness}=require(path.resolve(process.argv[2],'test-support/harness'));
(async()=>{
 const fixtures=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
 const h=await startHarness();
 try {
  const owner=await h.registerUser();const id='parked-output-fixture';const second='parked-output-ch2';
  const key=await h.addDevice(owner.token,id);
  const add=await h.request('POST',`/api/controllers/${id}/breakers`,{token:owner.token,body:{breaker_id:second,channel_number:2,name:'Unavailable physical channel 2'}});
  assert.equal(add.status,201);
  for(const [name,expected] of [['valid','OFF'],['fault','OFF'],['unexpected_high','ON']]) {
   const r=await h.telemetry(key,{...fixtures[name],controller_id:id});
   assert.equal(r.status,200,JSON.stringify(r.body));
   assert.equal(r.body.channels[1].result,'STATUS_ONLY');
   const b=await h.request('GET',`/api/breakers/${second}`,{token:owner.token});
   assert.equal(b.status,200);assert.equal(b.body.health.sensor_status,'error');
   assert.equal(b.body.latest,null);assert.equal(b.body.reported_contactor_state,expected);
   assert.equal(b.body.physical_feedback_state,'UNKNOWN');
  }
  const rows=await h.q('SELECT breaker_id,power FROM readings_log ORDER BY id');
  assert.equal(rows.length,1);assert.equal(rows[0].breaker_id,id);assert.equal(Number(rows[0].power),60);
  const command=await h.request('POST',`/api/breakers/${second}/commands`,{token:owner.token,body:{action:'ON'}});
  assert.ok(command.status>=400,'Unavailable second channel must not accept ON');
  console.log('PASS: actual two-channel firmware packets accepted by local backend; unavailable channel has no fabricated readings; GPIO state remains separate from physical feedback; ON is gated.');
 } finally {await h.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
