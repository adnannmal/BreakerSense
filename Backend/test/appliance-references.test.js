const {test}=require('node:test');
const assert=require('node:assert/strict');
const {rankReferences,lookupReferences}=require('../ml/references');
const {validateCatalog}=require('../ml/importReferences');
const catalog=require('../data/appliance-reference-tracebase.json');
const selection=require('../data/tracebase-selection.json');

function row(label,low,high){return {appliance_label:label,power_low_w:low,power_high_w:high,power_typical_w:(low+high)/2,active_samples:100,
  histogram:[{low_w:low,high_w:high,samples:100}],dataset_name:'test only',source_path:label};}
test('overlapping types remain ambiguous with no identity or confidence',()=>{
  const result=rankReferences([row('lamp',50,75),row('fan',40,80)],63);
  assert.equal(result.status,'AMBIGUOUS');assert.equal(result.appliance_label,null);assert.equal(result.confidence,null);
  assert.equal(result.candidates.length,2);assert.match(result.caution,/not identification/);
});
test('a single reference is only a possible match; zero/missing/out-of-range do not become guesses',()=>{
  assert.equal(rankReferences([row('lamp',50,75)],63).status,'POSSIBLE_MATCH');
  assert.equal(rankReferences([row('lamp',50,75)],9000).status,'NO_MATCH');
  assert.equal(rankReferences([],0).status,'NO_LOAD');
  for(const p of [null,undefined,NaN,Infinity,-2,'63'])assert.equal(rankReferences([],p).status,'INVALID_POWER');
});
test('a long or duplicate trace does not give a label extra votes',()=>{
  const a=row('lamp',50,75), b=row('fan',50,75);
  const original=rankReferences([a,b],63);
  assert.deepEqual(rankReferences([a,a,a,b],63),original);
});
test('an optional reference database failure does not throw',async()=>{
  const result=await lookupReferences({query:async()=>{throw new Error('offline')}},63);
  assert.equal(result.status,'UNAVAILABLE');assert.equal(result.confidence,null);
});
test('catalogue contains real attributed power-only data; incomplete fields and corrupt counts rejected',()=>{
  assert.equal(validateCatalog(catalog).length,64);
  assert.equal(catalog.source.license,'ODbL-1.0');
  assert.ok(catalog.signatures.length>40);
  assert.deepEqual(catalog.source.features_available,['power_w']);
  assert.ok(catalog.signatures.every(r=>!('power_factor' in r)&&!('current_a' in r)));
  const selected=new Set(selection.files.filter(f=>f.split==='reference').map(f=>f.path));
  assert.ok(catalog.signatures.every(r=>selected.has(r.source_path)),'evaluation files are never imported');
  for(const mutate of [c=>c.source.license='',c=>c.signatures[0].power_low_w=NaN,
    c=>c.signatures[0].active_samples++,c=>c.signatures.push(c.signatures[0])]){
    const copy=structuredClone(catalog);mutate(copy);assert.throws(()=>validateCatalog(copy));
  }
});
