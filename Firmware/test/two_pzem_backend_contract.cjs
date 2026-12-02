// Actual generated firmware packets, disposable local DB only. No Railway writes.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {startHarness}=require(path.resolve(process.argv[2],'test-support/harness'));
(async()=>{
 const fixtures=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
 const h=await startHarness();
 try {
  const owner=await h.registerUser(); const id='dual-meter-fixture'; const second='dual-meter-fixture-ch2';
  const key=await h.addDevice(owner.token,id);
  const add=await h.request('POST',`/api/controllers/${id}/breakers`,{token:owner.token,body:{breaker_id:second,channel_number:2,name:'Separate meter 2'}});
  assert.equal(add.status,201);
  const get=async breaker=>(await h.request('GET',`/api/breakers/${breaker}`,{token:owner.token})).body;
  const send=async name=>{
   const r=await h.telemetry(key,{...fixtures[name],controller_id:id});
   assert.equal(r.status,200,JSON.stringify(r.body));
   for(let i=0;i<2;i++) assert.equal(r.body.channels[i].result,fixtures[name].channels[i].sensor_ok ? 'STORED':'STATUS_ONLY');
  };
  await send('both_valid');
  let a=await get(id), b=await get(second);
  assert.equal(Number(a.latest.power),60); assert.equal(Number(b.latest.power),23);
  assert.equal(Number(a.latest.voltage),120); assert.equal(Number(b.latest.voltage),121);
  assert.equal(a.health.sensor_status,'online'); assert.equal(b.health.sensor_status,'online');
  assert.equal(a.reported_contactor_state,'OFF'); assert.equal(b.reported_contactor_state,'OFF');
  await send('primary_fault'); a=await get(id); b=await get(second);
  assert.equal(a.health.sensor_status,'error'); assert.equal(Number(a.latest.power),60);
  assert.equal(b.health.sensor_status,'online'); assert.equal(Number(b.latest.power),31);
  await send('secondary_fault'); a=await get(id); b=await get(second);
  assert.equal(a.health.sensor_status,'online'); assert.equal(Number(a.latest.power),61);
  assert.equal(b.health.sensor_status,'error'); assert.equal(Number(b.latest.power),31);
  await send('both_fault'); a=await get(id); b=await get(second);
  assert.equal(a.health.sensor_status,'error'); assert.equal(b.health.sensor_status,'error');
  assert.equal(Number(a.latest.power),61); assert.equal(Number(b.latest.power),31);
  await send('recovered'); a=await get(id); b=await get(second);
  assert.equal(a.health.sensor_status,'online'); assert.equal(b.health.sensor_status,'online');
  assert.equal(Number(a.latest.power),62); assert.equal(Number(b.latest.power),24);
  const duplicate=await h.telemetry(key,{...fixtures.recovered,controller_id:id});
  assert.equal(duplicate.status,200); assert.equal(duplicate.body.duplicate,true);
  await send('secondary_zero'); b=await get(second);
  assert.equal(b.health.sensor_status,'online'); assert.equal(Number(b.latest.power),0);
  assert.equal(Number(b.latest.current),0); assert.equal(Number(b.latest.voltage),121);
  const rows=await h.q('SELECT breaker_id,power FROM readings_log ORDER BY id');
  assert.deepEqual(rows.filter(r=>r.breaker_id===id).map(r=>Number(r.power)),[60,61,62]);
  assert.deepEqual(rows.filter(r=>r.breaker_id===second).map(r=>Number(r.power)),[23,31,24,0]);
  const queued=await h.request('POST',`/api/breakers/${second}/commands`,{token:owner.token,body:{action:'ON'}});
  assert.equal(queued.status,202);
  const polled=await h.request('POST','/api/device/v1/commands/poll',{apiKey:key,body:{controller_id:id}});
  assert.equal(polled.status,200); assert.equal(polled.body.commands[0].channel_index,2);
  const rejected=await h.request('POST',`/api/device/v1/commands/${queued.body.command_id}/ack`,{apiKey:key,body:{...fixtures.channel2_reject_ack,controller_id:id}});
  assert.equal(rejected.status,200); assert.equal(rejected.body.status,'REJECTED');
  assert.equal(rejected.body.physical_feedback_state,'UNKNOWN');
  a=await get(id); b=await get(second);
  assert.equal(a.reported_contactor_state,'OFF'); assert.equal(b.reported_contactor_state,'OFF');
  console.log('PASS: exact two-meter packets keep readings, faults, recovery and true zero independent; duplicate adds no history; channel-2 ON is rejected without changing output state.');
 } finally { await h.close(); }
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
