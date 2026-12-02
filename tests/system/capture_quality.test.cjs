// Manufactured validation fixtures only; never exported as real recordings.
const test=require('node:test');
const assert=require('node:assert/strict');
const {validate}=require('./capture_quality.cjs');
function capture(){
  return {appliance_label:'lamp',is_simulated:false,provenance:{source:'Live ESP32 UART observations'},
    capture_checks:{output_off:true,sampling:true,no_reset:true},end_records:[['loop-cutoff','30000','0','0','']],readings:Array.from({length:24},(_,i)=>({
      recorded_at:new Date(Date.UTC(2026,10,29)+i*3000).toISOString(),voltage:120,current:i>=6&&i<16 ? .5 : 0,
      power:i>=6&&i<16 ? 60 : 0,power_factor:i>=6&&i<16 ? 1 : 0,reported_gpio:i>=6&&i<16 ? 'ON' : 'OFF'}))};
}
test('accepts a clean independent on/off capture using the actual feature extractor',()=>assert.equal(validate(capture()).quality,'OK'));
test('rejects failed control checks, simulated provenance, short loads and missing baseline',()=>{
  const failed=capture();failed.capture_checks.no_reset=false;assert.equal(validate(failed).quality,'CAPTURE_FAILED');
  const simulated=capture();simulated.is_simulated=true;assert.equal(validate(simulated).quality,'INVALID_PROVENANCE');
  const short=capture();short.readings=short.readings.slice(0,8);assert.equal(validate(short).quality,'TOO_FEW_LOADED_READINGS');
  const baseline=capture();baseline.readings=baseline.readings.slice(6);assert.equal(validate(baseline).quality,'MISSING_IDLE_BASELINE');
});
test('rejects a fault-interrupted recording even if it contains enough load samples',()=>{
  const interrupted=capture();interrupted.end_records=[['controller-fault','20000','0','1','Backend heartbeat or poll stale']];
  assert.equal(validate(interrupted).quality,'INTERRUPTED_RUN');
});
