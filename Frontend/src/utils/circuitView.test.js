import test from 'node:test';
import assert from 'node:assert/strict';
import { liveValue, onUnavailable, circuitHref } from './circuitView.js';
test('live tiles never turn missing, stale or disconnected readings into zero', () => {
  const breaker = {health:{controller_online:true,sensor_status:'online'},latest:{stale:false,power:0}};
  assert.equal(liveValue(breaker,'power'),0);
  for (const value of [null,undefined,false,true,'', 'unknown',Infinity]) assert.equal(liveValue({...breaker,latest:{stale:false,power:value}},'power'),null);
  assert.equal(liveValue({...breaker,latest:{stale:true,power:60}},'power'),null);
  assert.equal(liveValue({...breaker,health:{controller_online:false,sensor_status:'online'}},'power'),null);
});
test('continuous control requires a fresh ready report and points recovery to Settings', () => {
  const breaker = {health:{controller_online:true,sensor_status:'online'},latest:{stale:false},capabilities:{continuous_control:true,remote_on_off:true,profile_verified:true,remote_fault_reset:true},control_status:{control_enabled:true,control_status_fresh:true}};
  assert.equal(onUnavailable(breaker),'');
  assert.match(onUnavailable({...breaker,control_status:{control_enabled:true,control_status_fresh:false}}),/Settings|ready/);
  assert.match(onUnavailable({...breaker,control_status:{state:'TRIPPED',latched:true}}),/Settings/);
});
test('measurement links retain the circuit and panel and encode identifiers', () => {
  const url = new URL(circuitHref('/measurements/voltage',{breaker_id:'circuit & one',controller_id:'esp32-1',panel_id:7}),'http://localhost');
  assert.equal(url.pathname,'/measurements/voltage');assert.equal(url.searchParams.get('breaker_id'),'circuit & one');assert.equal(url.searchParams.get('panel_id'),'7');
});
