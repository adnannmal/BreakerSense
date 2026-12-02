// Evaluate a saved /api/ml/dataset/export file. Real and simulated provenance
// are explicit; neighbouring readings never become separate train/test runs.
const fs = require('node:fs');
const path = require('node:path');
const {backend, output} = require('./paths.cjs');
const {writeReport} = require('./report.cjs');
const {runTraining} = backend('ml/train');
const {splitBySession} = backend('ml/evaluate');
const {normalizeLabel} = backend('ml/sessions');

function arg(name) { const index=process.argv.indexOf(name); return index<0 ? null : process.argv[index+1]; }
function main() {
  const filename=arg('--dataset');
  if (!filename) throw new Error('Usage: node tests/system/evaluate_ml.cjs --dataset export.json [--unknown-labels microwave,fan] [--include-simulated]');
  const input=JSON.parse(fs.readFileSync(path.resolve(filename),'utf8'));
  if (!Array.isArray(input.sessions)) throw new Error('Expected a dataset export with a sessions array');
  const includeSimulated=process.argv.includes('--include-simulated');
  const selected=input.sessions.filter(s=>(s.status===undefined||s.status==='COMPLETE')&&(s.quality===undefined||s.quality==='OK')&&
    (includeSimulated||s.is_simulated===false));
  const ids=new Set();
  const sessions=selected.map(s=>{
    const id=String(s.session_id??s.id??'');
    if (!id||ids.has(id)) throw new Error('Every recording needs a unique session_id; duplicates can leak into evaluation');
    ids.add(id);
    const label=normalizeLabel(s.appliance_label);
    if (label.error) throw new Error(`Invalid appliance label in session ${id}`);
    if (!Array.isArray(s.readings)) throw new Error(`Session ${id} has no readings array`);
    return {id,appliance_label:label.value,readings:s.readings};
  });
  const unknown=(arg('--unknown-labels')||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  const dataKind=!selected.length?'NO ELIGIBLE RECORDINGS':selected.every(s=>s.is_simulated===false)?'USER-LABELED REAL RECORDINGS':'SIMULATED / UNVERIFIED RECORDINGS';
  let report;
  try {
    const trained=runTraining(sessions,{seed:42,unknownTestLabels:unknown});
    const split=splitBySession(trained.model.examples,{seed:42,testFraction:trained.metrics.split.test_fraction});
    const trainingIds=new Set(split.train.map(e=>e.session_id));
    if (split.test.some(e=>trainingIds.has(e.session_id))) throw new Error('Recording-session leakage in evaluation');
    if (JSON.stringify(split.test.map(e=>e.session_id).sort())!==JSON.stringify([...trained.metrics.split.test_session_ids].sort())) throw new Error('Evaluation split does not match the recorded test sessions');
    report={status:'EVALUATED',data_kind:dataKind,
      scope:'Session-level held-out and leave-one-session-out evaluation. Accuracy describes this supplied dataset, not unrecorded appliances or simultaneous-load identification.',
      supplied_sessions:input.sessions.length,selected_sessions:sessions.length,
      excluded_sessions:input.sessions.length-sessions.length,metrics:trained.metrics,dataset:trained.dataset,warnings:trained.warnings};
  } catch(error) {
    if (error.code!=='INSUFFICIENT_TRAINING_DATA') throw error;
    report={status:'INSUFFICIENT_DATA',data_kind:dataKind,scope:'No accuracy claimed. Need at least two known appliances with two usable independent recordings each; five or more is the target.',
      supplied_sessions:input.sessions.length,selected_sessions:sessions.length,details:error.details,message:error.message};
    process.exitCode=2;
  }
  const target=arg('--output')||output(includeSimulated?'ml-dataset-simulated-report.json':'ml-real-report.json');
  writeReport(report,path.resolve(target));
  console.log(JSON.stringify({status:report.status,data_kind:report.data_kind,sessions:report.selected_sessions,
    holdout_accuracy:report.metrics?.holdout?.accuracy??null,macro_f1:report.metrics?.holdout?.macro_f1??null,
    unknown_detection:report.metrics?.open_set?.unknown_detection_rate??null,report:path.resolve(target)},null,2));
}
try { main(); } catch(error) { console.error(error.message); process.exitCode=1; }
