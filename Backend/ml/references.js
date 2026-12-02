// Supporting power-only evidence. Never converts overlap into a trained identity.
const { extractApplianceEvent, recentEventWindow, DEFAULTS } = require('./features');
const { median } = require('./stats');

const METHOD = 'public-power-overlap-v1';
const CAUTION = 'Power-only overlap is a possible appliance type, not identification or calibrated confidence.';

function rankReferences(rows, powerW, limit = 5) {
  const power = typeof powerW === 'number' ? powerW : NaN;
  const base = { method: METHOD, power_w: Number.isFinite(power) ? power : null,
    appliance_label: null, confidence: null, caution: CAUTION, candidates: [], total_candidates: 0 };
  if (!Number.isFinite(power) || power < 0) return { ...base, status: 'INVALID_POWER' };
  if (power < DEFAULTS.noLoadW) return { ...base, status: 'NO_LOAD' };
  const tolerance = Math.max(2.5, 0.2 * power);
  const grouped = new Map();
  for (const row of rows) {
    const low = Number(row.power_low_w), high = Number(row.power_high_w);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > power + tolerance || high < power - tolerance) continue;
    const bins = row.histogram;
    if (!Array.isArray(bins) || !(Number(row.active_samples) > 0)) continue;
    const support = bins.reduce((n, b) => n + (b.low_w <= power + tolerance && b.high_w >= power - tolerance ? Number(b.samples) : 0), 0) / Number(row.active_samples);
    if (!Number.isFinite(support) || support <= 0) continue;
    const reference = { dataset: row.dataset_name, source_key: row.source_key, source_url: row.source_url,
      revision: row.revision, source_path: row.source_path, blob_sha: row.blob_sha,
      source_category: row.source_category, region: row.metadata?.region || null,
      license: row.license, license_url: row.license_url, attribution: row.attribution,
      power_low_w: low, power_typical_w: Number(row.power_typical_w), power_high_w: high };
    const previous = grouped.get(row.appliance_label);
    if (!previous || support > previous.score) grouped.set(row.appliance_label, {
      appliance_label: row.appliance_label, score: support, reference,
    });
  }
  const ranked = [...grouped.values()].sort((a,b) => b.score-a.score || a.appliance_label.localeCompare(b.appliance_label));
  return { ...base, status: ranked.length > 1 ? 'AMBIGUOUS' : ranked.length ? 'POSSIBLE_MATCH' : 'NO_MATCH',
    total_candidates: ranked.length,
    candidates: ranked.slice(0, limit).map(({score,...r}) => ({...r, reference_overlap_score: Math.round(score*10000)/10000})),
    score_meaning: 'Fraction of active reference samples in overlapping power bins; not a probability or overall accuracy.',
  };
}

async function lookupReferences(db, powerW) {
  if (typeof powerW !== 'number' || !Number.isFinite(powerW) || powerW < DEFAULTS.noLoadW) return rankReferences([], powerW);
  const tolerance = Math.max(2.5, 0.2 * powerW);
  try {
    const {rows} = await db.query(`
      SELECT r.*, s.dataset_name, s.source_url, s.revision, s.license, s.license_url, s.attribution, s.metadata
      FROM ml_appliance_references r JOIN ml_appliance_reference_sources s USING (source_key)
      WHERE s.enabled = TRUE AND r.power_low_w <= $1 AND r.power_high_w >= $2`,
    [powerW + tolerance, Math.max(0, powerW - tolerance)]);
    const result = rankReferences(rows, powerW);
    // Distinguish an empty catalogue from an ordinary out-of-range observation.
    if (!rows.length) {
      const count = await db.query(`SELECT COUNT(*)::int AS n FROM ml_appliance_references r
        JOIN ml_appliance_reference_sources s USING (source_key) WHERE s.enabled = TRUE`);
      if (!count.rows[0]?.n) return {...result, status:'CATALOG_EMPTY'};
    }
    return result;
  } catch {
    // A failed optional lookup must never discard telemetry or a trained prediction.
    return {...rankReferences([], powerW), status:'UNAVAILABLE', reason:'REFERENCE_DATABASE_UNAVAILABLE'};
  }
}

async function referenceRecent(db, {breakerId, minutes = 3}) {
  const {rows} = await db.query(`SELECT r.created_at, r.voltage, r.current, r.power, r.power_factor, b.sensor_status
    FROM readings_log r JOIN breakers b ON b.breaker_id=r.breaker_id
    WHERE r.breaker_id=$1 AND r.created_at >= NOW()-make_interval(mins => $2::int) ORDER BY r.created_at`, [breakerId,minutes]);
  const last=rows.at(-1);
  if (last && ['error','offline'].includes(last.sensor_status)) return {status:'NO_RECENT_DATA',reason:'SENSOR_FAULT'};
  if (!last || Date.now()-new Date(last.created_at).getTime()>30000) return {status:'NO_RECENT_DATA'};
  const cleanLast=rows.slice(-3).filter(r=>r.power!==null && Number.isFinite(Number(r.power))).map(r=>Number(r.power));
  if (cleanLast.length<3) return {status:'INSUFFICIENT_DATA'};
  const now=median(cleanLast.slice(-2));
  if (now<DEFAULTS.noLoadW) return {status:'NO_LOAD'};
  if (Math.max(...cleanLast)-Math.min(...cleanLast)>Math.max(DEFAULTS.onsetMinDeltaW,.15*Math.max(...cleanLast))) return {status:'INSUFFICIENT_DATA',reason:'LOAD_CHANGING'};
  const recent=recentEventWindow(rows),event=extractApplianceEvent(recent.rows);
  if (!event.ok) return {status:event.reason==='NO_LOAD_DETECTED'?'NO_LOAD':'INSUFFICIENT_DATA',reason:event.reason};
  if (now-event.baseline_power_w<DEFAULTS.noLoadW) return {status:'NO_LOAD'};
  return {status:'OK',measured_at:new Date(last.created_at).toISOString(),features:event.features,
    reference_evidence:await lookupReferences(db,event.features.power_w)};
}

module.exports={METHOD,CAUTION,rankReferences,lookupReferences,referenceRecent};
