const fs=require('node:fs'),path=require('node:path');
const {rankReferences}=require('../../ml/references');
const c=require('../../data/appliance-reference-tracebase.json');
const holdout=require('../../.local-data/tracebase/holdout.json');
const selection=require('../../data/tracebase-selection.json');
const rows=c.signatures.map(r=>({...c.source,...r,metadata:c.source}));
const trainingPaths=new Set(c.signatures.map(r=>r.source_path));
if(holdout.some(h=>trainingPaths.has(h.source_path)))throw new Error('Evaluation trace leaked into references');
const selectedTraining=new Set(selection.files.filter(r=>r.split==='reference').map(r=>r.path));
if(c.signatures.some(r=>!selectedTraining.has(r.source_path)))throw new Error('Reference outside selected training split');
const traces=[],totals={windows:0,top1:0,top5:0,ambiguous:0,no_match:0};
for(const trace of holdout){
  const stats={source_path:trace.source_path,label:trace.appliance_label,holdout:trace.holdout,windows:trace.windows.length,top1:0,top5:0,ambiguous:0,no_match:0};
  for(const window of trace.windows){
    const r=rankReferences(rows,window.power_w);
    stats.top1+=r.candidates[0]?.appliance_label===trace.appliance_label;
    stats.top5+=r.candidates.some(c=>c.appliance_label===trace.appliance_label);
    stats.ambiguous+=r.status==='AMBIGUOUS';stats.no_match+=r.status==='NO_MATCH';
  }
  traces.push(stats);for(const key of Object.keys(totals))totals[key]+=stats[key];
}
const byHoldout={};for(const kind of ['source_meter','day_same_meter']){
 const group=traces.filter(t=>t.holdout===kind&&t.windows);
 const n=group.reduce((s,t)=>s+t.windows,0);
 byHoldout[kind]={traces:group.length,windows:n,first_candidate_label_match_rate:group.reduce((s,t)=>s+t.top1,0)/n,top5_candidate_coverage:group.reduce((s,t)=>s+t.top5,0)/n};
}
const used=traces.filter(t=>t.windows);
const result={scope:'Power-only reference ranking on selected held-out trace windows. These are suggestion-coverage metrics, not PZEM hardware accuracy or identification confidence. Source-meter holdout is within category; meter identity is not guaranteed to equal a distinct appliance.',
 revision:c.source.revision,reference_signatures:rows.length,evaluation_files:holdout.length,totals,
 first_candidate_label_match_rate:totals.top1/totals.windows,top5_candidate_coverage:totals.top5/totals.windows,
 mean_per_trace_first_candidate_match_rate:used.reduce((s,t)=>s+t.top1/t.windows,0)/used.length,
 mean_per_trace_top5_coverage:used.reduce((s,t)=>s+t.top5/t.windows,0)/used.length,by_holdout:byHoldout,traces,
 fixture_power_examples:[6.9,19,21,63,200].map(w=>{const r=rankReferences(rows,w);return {power_w:w,status:r.status,total_candidates:r.total_candidates,candidates:r.candidates.map(c=>c.appliance_label)};})};
fs.writeFileSync(path.join(__dirname,'../../.local-data/tracebase/evaluation-result.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({...result,traces:undefined},null,2));
