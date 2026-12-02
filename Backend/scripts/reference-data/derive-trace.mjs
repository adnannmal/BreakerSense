// Derive reproducible power-only reference statistics; never invent PF/current.
export function deriveTrace(text, file, revision) {
  const bySecond = new Map();
  let invalid = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = line.split(';');
    const m = p[0]?.trim().match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
    const w = Number(p[1]?.trim());
    if (!m || p.length < 3 || !p[1]?.trim() || !Number.isFinite(w) || w < 0 || w > 10000) { invalid++; continue; }
    const t = Date.UTC(+m[3], +m[2]-1, +m[1], +m[4], +m[5], +m[6]);
    if (!bySecond.has(t)) bySecond.set(t, []);
    bySecond.get(t).push(w);
  }
  const quantile = (a,q) => a[Math.floor((a.length-1)*q)] ?? null;
  const median = a => quantile(a.sort((x,y)=>x-y),.5);
  const buckets = new Map();
  for (const [t,values] of bySecond) {
    const b = Math.floor(t/3000)*3000;
    if (!buckets.has(b)) buckets.set(b,[]);
    buckets.get(b).push(median(values));
  }
  const all = [...buckets].sort((a,b)=>a[0]-b[0]).map(([t,p])=>[t,median(p)]);
  const active = all.filter(([,w])=>w>=1.5);
  const powers=active.map(([,w])=>w).sort((a,b)=>a-b);
  const histogram = new Map();
  for(const w of powers){const bin=Math.floor(Math.log(w)/Math.log(1.15));histogram.set(bin,(histogram.get(bin)||0)+1);}
  const windows = new Map();
  for(const [t,w] of all){const b=Math.floor(t/30000)*30000;if(!windows.has(b))windows.set(b,[]);windows.get(b).push([t,w]);}
  const evaluationWindows=[...windows.values()].filter(a=>a.length>=4 && a.at(-1)[0]-a[0][0]>=15000 && a.filter(([,w])=>w>=1.5).length/a.length>=.8).map(a=>({power_w:median(a.map(([,w])=>w)),samples:a.length}));
  return {...file,revision,method:'tracebase-power-reference-v1',sample_count:bySecond.size,invalid_samples:invalid,bucket_count:all.length,active_samples:powers.length,
    eligible:powers.length>=30, power_low_w:quantile(powers,.05),power_typical_w:quantile(powers,.5),power_high_w:quantile(powers,.95),
    histogram:[...histogram].sort((a,b)=>a[0]-b[0]).map(([bin,count])=>({low_w:1.15**bin,high_w:1.15**(bin+1),samples:count})),
    evaluation_windows:evaluationWindows,missing_features:['current_a','apparent_power_va','power_factor','startup_spike_ratio'],
    resampling:'Median within observed 3-second buckets; missing buckets not interpolated. Upstream local-clock values used only for relative bucketing.'};
}
