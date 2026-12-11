// Private qualification harness only; production activation remains a separate held step.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {startHarness}=require('../../test-support/harness');
const {LOCAL_DUAL_PROTECTION,registerVerifiedProfile,unregisterProfile,onBlockedReason}=require('../../services/controlStatus');
const version='pzem-v1-dual-protect-10';
let h,owner,key,sequence=1;
const packet=(extra={})=>({controller_id:'local-protect',sequence:sequence++,firmware_version:version,
  channels:[{channel_index:1,voltage_v:120,current_a:0,power_w:0,energy_kwh:1,frequency_hz:60,power_factor:0,
    sensor_ok:true,reported_output_state:'OFF',...extra}]});
const command=action=>h.request('POST','/api/breakers/local-protect/commands',{token:owner.token,body:{action}});
before(async()=>{
  h=await startHarness();owner=await h.registerUser();key=await h.addDevice(owner.token,'local-protect');
  registerVerifiedProfile(version,LOCAL_DUAL_PROTECTION);
});
after(async()=>{unregisterProfile(version);if(h)await h.close();});
test('local protection capabilities do not claim remote limit setting, reset, or physical contact feedback',async()=>{
  assert.equal((await h.telemetry(key,packet())).status,200);
  const b=(await h.request('GET','/api/breakers/local-protect',{token:owner.token})).body;
  assert.equal(b.capabilities.fault_telemetry,true);assert.equal(b.capabilities.local_fault_reset,true);
  for(const name of ['protection_config_remote','protection_config_reported','remote_fault_reset','physical_contact_feedback'])assert.equal(b.capabilities[name],false,name);
  assert.equal(b.protection_config.remote_configuration_supported,false);
  assert.equal(b.protection_config.applied_version,null);
});
test('ON waits for a fault report even when meter data is fresh; OFF remains available',async()=>{
  const on=await command('ON');assert.equal(on.status,409);assert.equal(on.body.error.code,'FAULT_STATUS_UNCONFIRMED');
  assert.equal((await command('OFF')).status,202);
});
test('fresh CLEAR local profile permits ON without fabricating a remote applied configuration',async()=>{
  assert.equal((await h.telemetry(key,packet({fault_state:'CLEAR',fault_latched:false}))).status,200);
  const on=await command('ON');assert.equal(on.status,202,JSON.stringify(on.body));
  const b=(await h.request('GET','/api/breakers/local-protect',{token:owner.token})).body;
  assert.equal(b.protection_config.applied_version,null);
});
test('missing, stale, unknown or latched local fault status blocks ON',()=>{
  const good={c_firmware_version:version,fault_state:'CLEAR',fault_latched:false,fault_status_received_at:new Date()};
  assert.equal(onBlockedReason(good,null),null);
  for(const extra of [{fault_state:null},{fault_state:'UNKNOWN'},{fault_latched:null},{fault_status_received_at:new Date(0)}]){
    assert.equal(onBlockedReason({...good,...extra},null).code,'FAULT_STATUS_UNCONFIRMED');
  }
  assert.equal(onBlockedReason({...good,fault_latched:true},null).code,'BREAKER_TRIPPED');
});
test('local OVER_POWER telemetry blocks ON while OFF remains available',async()=>{
  const r=await h.telemetry(key,packet({fault_state:'TRIPPED',fault_latched:true,fault_code:'OVER_POWER',fault_event_id:'bench-power-trip'}));
  assert.equal(r.status,200,JSON.stringify(r.body));
  const on=await command('ON');assert.equal(on.status,409);assert.equal(on.body.error.code,'BREAKER_TRIPPED');
  assert.equal((await command('OFF')).status,202);
  const b=(await h.request('GET','/api/breakers/local-protect',{token:owner.token})).body;
  assert.equal(b.control_status.state,'TRIPPED');assert.equal(b.control_status.latched,true);
  assert.equal(b.physical_feedback_state,'UNKNOWN');
});
