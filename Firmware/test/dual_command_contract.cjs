// Generated dual-controller acknowledgments, real backend, disposable database only.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {startHarness}=require(path.resolve(process.argv[2],'test-support/harness'));
(async()=>{
 const f=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));const h=await startHarness();
 try{
  const owner=await h.registerUser(),id='dual-control-local',second='dual-control-local-2';
  const key=await h.addDevice(owner.token,id);
  assert.equal((await h.request('POST',`/api/controllers/${id}/breakers`,{token:owner.token,body:{breaker_id:second,channel_number:2,name:'Breaker 2'}})).status,201);
  const ch=(n,state,power)=>({channel_index:n,sensor_ok:true,reported_output_state:state,voltage_v:120,current_a:power/120,power_w:power,energy_kwh:n,frequency_hz:60,power_factor:1});
  let sequence=1;
  const telemetry=async(a,b)=>{
   const r=await h.telemetry(key,{controller_id:id,sequence:sequence++,firmware_version:'pzem-v1-dual-demo-6',channels:[ch(1,a,60),ch(2,b,23)]});
   assert.equal(r.status,200);assert.deepEqual(r.body.channels.map(c=>c.result),['STORED','STORED']);
  };
  const state=async()=>Promise.all([id,second].map(async x=>(await h.request('GET',`/api/breakers/${x}`,{token:owner.token})).body.reported_contactor_state));
  const queue=async(breaker,action)=>{const r=await h.request('POST',`/api/breakers/${breaker}/commands`,{token:owner.token,body:{action}});assert.equal(r.status,202);return r.body;};
  const poll=async()=>{const r=await h.request('POST','/api/device/v1/commands/poll',{apiKey:key,body:{controller_id:id}});assert.equal(r.status,200);return r.body.commands;};
  const ack=async(command,fixture)=>{const r=await h.request('POST',`/api/device/v1/commands/${command.command_id}/ack`,{apiKey:key,body:{...f[fixture],controller_id:id}});assert.equal(r.status,200);return r.body;};
  await telemetry('OFF','OFF');
  const capability=await h.request('GET',`/api/controllers/${id}`,{token:owner.token});
  assert.equal(capability.status,200);assert.equal(capability.body.firmware_version,'pzem-v1-dual-demo-6');
  const one=await queue(id,'ON'),two=await queue(second,'ON');
  assert.deepEqual((await poll()).map(c=>c.channel_index).sort(),[1,2]);
  await ack(one,'on1');assert.deepEqual(await state(),['ON','OFF']);
  await ack(two,'on2');assert.deepEqual(await state(),['ON','ON']);
  const off1=await queue(id,'OFF');await poll();await ack(off1,'off1');
  assert.deepEqual(await state(),['OFF','ON']);
  const duplicate=await ack(one,'on1');assert.equal(duplicate.duplicate,true);
  assert.deepEqual(await state(),['OFF','ON']);
  const off2=await queue(second,'OFF');await poll();await ack(off2,'off2');
  assert.deepEqual(await state(),['OFF','OFF']);
  const denied=await queue(second,'ON');await poll();const rejection=await ack(denied,'disarmed');
  assert.equal(rejection.status,'REJECTED');assert.match(rejection.failure_reason,/not armed/);
  assert.deepEqual(await state(),['OFF','OFF']);
  await telemetry('OFF','OFF');
  const invalidOwner=await h.registerUser();
  assert.equal((await h.request('POST',`/api/breakers/${second}/commands`,{token:invalidOwner.token,body:{action:'ON'}})).status,404);
  const cancelOn=await queue(second,'ON'),cancelOff=await queue(second,'OFF');
  const pending=await poll();assert.ok(pending.some(c=>c.command_id===cancelOff.command_id));assert.ok(!pending.some(c=>c.command_id===cancelOn.command_id));
  console.log('PASS: actual dual-channel commands/ACKs route independently, duplicate ACK cannot restore stale ON, reported firmware gates UI capability, disarmed ON is rejected, OFF cancels pending ON and ownership is enforced.');
 }finally{await h.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
