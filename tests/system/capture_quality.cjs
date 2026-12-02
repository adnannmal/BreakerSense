const fs = require('node:fs');
const {backend} = require('./paths.cjs');
const {extractApplianceEvent} = backend('ml/features');
const {normalizeLabel} = backend('ml/sessions');
function validate(capture) {
  const label = normalizeLabel(capture.appliance_label);
  if (label.error) return {quality:'INVALID_LABEL',details:{reason:label.error}};
  if (capture.is_simulated !== false || capture.provenance?.source !== 'Live ESP32 UART observations')
    return {quality:'INVALID_PROVENANCE',details:{reason:'Expected a direct real UART capture'}};
  if (!capture.capture_checks || !Object.values(capture.capture_checks).every(Boolean))
    return {quality:'CAPTURE_FAILED',details:{reason:'Controller/transport capture checks did not all pass'}};
  const ends=capture.end_records||[];
  if(ends.length!==1||!['timer-cutoff','loop-cutoff'].includes(ends[0][0])||
      Number(ends[0][1])<29000||Number(ends[0][1])>31000||ends[0][2]!=='0'||ends[0][3]!=='0')
    return {quality:'INTERRUPTED_RUN',details:{reason:'Expected one complete, fault-free 30-second output window'}};
  const rows = capture.readings || [];
  const active = rows.filter(r=>r.reported_gpio==='ON' && Number(r.power)>=2);
  if (active.length < 5) return {quality:'TOO_FEW_LOADED_READINGS',details:{samples:active.length}};
  const start = new Date(active[0].recorded_at).getTime();
  const stop = new Date(active.at(-1).recorded_at).getTime();
  const before = rows.filter(r=>new Date(r.recorded_at).getTime()<start && r.reported_gpio==='OFF' && Number(r.power)<=1.5);
  const after = rows.filter(r=>new Date(r.recorded_at).getTime()>stop && r.reported_gpio==='OFF' && Number(r.power)<=1.5);
  if (before.length < 4 || after.length < 3) return {quality:'MISSING_IDLE_BASELINE',details:{before:before.length,after:after.length}};
  const event = extractApplianceEvent(rows);
  if (!event.ok) return {quality:event.reason,details:{reason:event.reason,samples:event.total_samples}};
  return {quality:'OK',details:{feature_version:event.feature_version,onset_detected:event.onset_detected,
    steady_samples:event.steady_samples,features:event.features,baseline_power_w:event.baseline_power_w,
    timing_note:'Host UTC receipt timestamps at approximately three-second sampling; not electrical switching latency'}};
}
if(require.main===module){
  try {console.log(JSON.stringify(validate(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={validate};
