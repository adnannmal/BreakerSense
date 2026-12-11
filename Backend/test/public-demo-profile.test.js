const {test}=require('node:test');
const assert=require('node:assert/strict');
const {firmwareCapabilities,onBlockedReason}=require('../services/controlStatus');
test('public fixture profile is exact and advertises local limits without remote reset/config claims',()=>{
 const c=firmwareCapabilities('pzem-v1-dual-protect-11');
 assert.equal(c.verified,true);assert.equal(c.remote_on_off,true);assert.equal(c.requires_fault_state_for_on,true);
 for(const k of ['protection_config_remote','protection_config_reported','remote_fault_reset','physical_contact_feedback'])assert.equal(c[k],false,k);
 for(const v of ['pzem-v1-dual-protect-11-fake','pzem-v1-dual-protect-110','pzem-v1-dual-protect-10-local'])assert.equal(firmwareCapabilities(v).verified,false,v);
});
test('public fixture ON needs fresh CLEAR and remains blocked by unknown, stale or latched faults',()=>{
 const good={c_firmware_version:'pzem-v1-dual-protect-11',fault_state:'CLEAR',fault_latched:false,fault_status_received_at:new Date()};
 assert.equal(onBlockedReason(good,null),null);
 for(const extra of [{fault_state:'UNKNOWN'},{fault_latched:null},{fault_status_received_at:new Date(0)}])assert.equal(onBlockedReason({...good,...extra},null).code,'FAULT_STATUS_UNCONFIRMED');
 assert.equal(onBlockedReason({...good,fault_state:'TRIPPED',fault_latched:true},null).code,'BREAKER_TRIPPED');
});
