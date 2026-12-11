import test from "node:test";
import assert from "node:assert/strict";
import { batteryStatus } from "./batteryStatus.js";
const now=Date.now();
const battery={available:true,estimated:true,method:"voltage_lut_v1",voltage_v:3.8,estimated_percent:55,observed_at:new Date(now).toISOString()};
test("battery shows voltage and explicit estimate including true zero",()=>{
  assert.equal(batteryStatus(battery,now).label,"~55%");
  assert.match(batteryStatus(battery,now).detail,/3.80 V.*Estimated/);
  assert.equal(batteryStatus({...battery,estimated_percent:0},now).label,"~0%");
});
test("battery does not fabricate a percentage for absent, invalid or stale data",()=>{
  for(const value of [null,{}, {...battery,available:false},{...battery,estimated_percent:null},
    {...battery,estimated_percent:101},{...battery,voltage_v:5},{...battery,voltage_v:"3.8"},
    {...battery,method:"unknown"},{...battery,observed_at:new Date(now+6000).toISOString()}]){
    assert.equal(batteryStatus(value,now).available,false);
  }
  assert.equal(batteryStatus(battery,now+30000).available,false);
});
