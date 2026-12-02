import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizePowerContinuity as summarize} from './powerContinuity.js';
const base=Date.parse('2026-12-02T07:00:00Z');
const sample=(observed,contact,extra={})=>({started_at:new Date(base+observed).toISOString(),last_seen_at:new Date(base+contact).toISOString(),seconds_since_seen:(observed-contact)/1000,online:true,breakers:[{channel:1,output:'OFF'},{channel:2,output:'OFF'}],...extra});
test('duplicate polls do not invent extra heartbeats or a zero downtime claim',()=>{
  const s=summarize([sample(0,0),sample(2000,0),sample(4000,3000),sample(6000,6000)]);
  assert.equal(s.distinct_heartbeats,3); assert.equal(s.longest_server_heartbeat_gap_ms,3000);
  assert.equal(s.longest_observer_poll_gap_ms,2000); assert.equal(s.all_observed_outputs_off,true);
  assert.equal(summarize([sample(0,0)]).longest_server_heartbeat_gap_ms,null);
  assert.equal(summarize([]).all_observed_outputs_off,false);
});
test('a stalled contact and later recovery retain the full observed gap',()=>{
  const s=summarize([sample(0,0),sample(4000,3000),sample(14000,3000),sample(16000,15000)]);
  assert.equal(s.longest_server_heartbeat_gap_ms,12000); assert.equal(s.maximum_reported_contact_age_s,11);
  assert.equal(s.longest_observer_poll_gap_ms,10000);
});
test('observer failures and reported ON/offline are independent failures',()=>{
  const s=summarize([sample(0,0),{started_at:new Date(base+2000).toISOString(),error:'timeout'},sample(4000,3000,{online:false,breakers:[{channel:1,output:'ON'},{channel:2,output:'OFF'}]})]);
  assert.equal(s.errors,1); assert.equal(s.server_offline_observations,1);assert.equal(s.all_observed_outputs_off,false);
});
