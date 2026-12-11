// Real local backend + disposable PGlite. Never contacts Railway or sends email.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const backend=path.resolve(process.argv[2]);
const fixtures=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const {startHarness}=require(path.join(backend,'test-support/harness'));
(async()=>{
 const h=await startHarness({env:{EMAIL_PROVIDER:'disabled'}});
 try{
  const owner=await h.registerUser();
  const key=await h.addDevice(owner.token,'fault-v9-contract');
  await h.addBreaker(owner.token,'fault-v9-contract','fault-v9-channel2',2);
  const send=body=>h.request('POST','/api/device/v1/events',{apiKey:key,body:{controller_id:'fault-v9-contract',...body}});
  const initial=await send(fixtures.trip);
  assert.equal(initial.status,200);assert.equal(initial.body.results[0].result,'ACCEPTED');
  assert.equal(initial.body.results[0].status_effect,'APPLIED');
  assert.equal(initial.body.results[0].breaker_id,'fault-v9-contract');
  const replay=await send(fixtures.trip);assert.equal(replay.body.results[0].result,'DUPLICATE');
  const changed=structuredClone(fixtures.trip);changed.events[0].reason='conflicting content';
  assert.equal((await send(changed)).body.results[0].result,'CONFLICT');
  assert.equal((await h.q('SELECT COUNT(*)::int AS n FROM device_events'))[0].n,1);
  assert.equal((await h.q('SELECT fault_latched FROM breakers WHERE channel_number=1'))[0].fault_latched,true);
  const reset=await send(fixtures.reset);assert.equal(reset.status,200);
  assert.equal(reset.body.results[0].result,'ACCEPTED');assert.equal(reset.body.results[0].status_effect,'APPLIED');
  assert.equal((await h.q('SELECT fault_latched FROM breakers WHERE channel_number=1'))[0].fault_latched,false);
  const second=await send(fixtures.measured);assert.equal(second.status,200);
  assert.equal(second.body.results[0].result,'ACCEPTED');
  assert.equal(second.body.results[0].breaker_id,'fault-v9-channel2');
  const stored=(await h.q('SELECT * FROM device_events WHERE event_id=$1',[fixtures.measured.events[0].event_id]))[0];
  assert.equal(stored.uptime_ms,'4294968295'); // 64-bit monotonic uptime survives millis rollover.
  assert.equal(stored.limit_values.power_w,50);assert.equal(stored.measured.voltage_v,120);
  const telemetry=await h.telemetry(key,{controller_id:'fault-v9-contract',...fixtures.telemetry});
  assert.equal(telemetry.status,200);assert.equal(telemetry.body.channels.length,2);
  const state=(await h.q('SELECT fault_state,fault_code,fault_latched FROM breakers WHERE channel_number=1'))[0];
  assert.equal(state.fault_state,'TRIPPED');assert.equal(state.fault_code,'OVER_POWER');assert.equal(state.fault_latched,true);
  assert.equal((await h.q('SELECT COUNT(*)::int AS n FROM email_outbox'))[0].n,0);
  console.log('PASS: generated firmware trip/reset payloads, duplicate/conflict receipts, channel mapping, latch status, immutable values and 64-bit uptime against disposable backend.');
 }finally{await h.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
