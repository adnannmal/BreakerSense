const {test}=require('node:test');
const assert=require('node:assert/strict');
const {firmwareCapabilities,onBlockedReason}=require('../services/controlStatus');

test('production remote profile is exact; local and lookalike versions stay unqualified',()=>{
 const caps=firmwareCapabilities('pzem-v1-remote-12');
 for(const key of ['verified','remote_on_off','remote_fault_reset','protection_config_remote','requires_protection_state_for_on','requires_boot_identity','continuous_control'])assert.equal(caps[key],true,key);
 assert.equal(caps.local_arming_required,false);
 assert.equal(caps.physical_contact_feedback,false);
 for(const version of ['pzem-v1-remote-12-local','pzem-v1-remote-120','pzem-v1-remote-12-fake'])assert.equal(firmwareCapabilities(version).verified,false,version);
 assert.equal(firmwareCapabilities('pzem-v1-dual-protect-11').local_arming_required,true);
});

test('production ON still needs fresh clear status, current boot, enabled controls and acknowledged limits',()=>{
 const good={c_firmware_version:'pzem-v1-remote-12',fault_state:'CLEAR',fault_latched:false,fault_status_received_at:new Date(),
  c_control_boot_id:'aaaaaaaaaaaaaaaa',control_enabled:true,control_status_at:new Date(),protection_applied_version:1};
 const applied={version:1,status:'APPLIED'};
 assert.equal(onBlockedReason(good,applied),null);
 assert.equal(onBlockedReason({...good,c_control_boot_id:null},applied).code,'CONTROL_NOT_READY');
 assert.equal(onBlockedReason({...good,control_enabled:false},applied).code,'CONTROL_NOT_READY');
 assert.equal(onBlockedReason({...good,fault_status_received_at:new Date(0)},applied).code,'FAULT_STATUS_UNCONFIRMED');
 assert.equal(onBlockedReason({...good,fault_latched:true},applied).code,'BREAKER_TRIPPED');
 assert.equal(onBlockedReason(good,{version:2,status:'DELIVERED'}).code,'PROTECTION_CONFIG_PENDING');
});
