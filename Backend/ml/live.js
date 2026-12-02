// Appliance guess from a breaker's most recent readings, shared by:
//   - live classification on every incoming reading (services/ingest.js, throttled)
//   - GET /api/ml/breakers/:breaker_id/prediction   (on demand)
//   - GET /api/ml/breakers/:breaker_id/current-guess (latest saved live guess)
//
// "confidence" is the k-NN vote share of the nearest labeled recordings: a heuristic agreement
// score, NOT a calibrated probability. It is shown as "% match", never as "% sure".

const { extractApplianceEvent, recentEventWindow, toVector, DEFAULTS: FEATURE_DEFAULTS } = require("./features");
const { predictKnn } = require("./classifier");
const { median } = require("./stats");
const { lookupReferences } = require("./references");

const CONFIDENCE_METHOD = "knn_vote_share (heuristic agreement of the nearest recordings, not a probability)";
const STALE_READING_MS = 30 * 1000;

function int(name, fallback) {
  const n = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== "" && Number.isFinite(n) ? n : fallback;
}

function liveConfig() {
  return {
    // Classify at most once per breaker per this many seconds (readings arrive about every 3 s).
    // 0 = classify on every reading.
    intervalSeconds: int("ML_LIVE_INTERVAL_SECONDS", 15),
    // A saved guess older than this is not used for alerts or shown as "current".
    maxGuessAgeSeconds: int("ML_GUESS_MAX_AGE_SECONDS", 60),
    windowMinutes: int("ML_LIVE_WINDOW_MINUTES", 3),
    enabled: process.env.ML_LIVE_DISABLED !== "true",
  };
}

async function latestModel(db, userId) {
  const r = await db.query(`SELECT * FROM ml_models WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [userId]);
  return r.rows[0] || null;
}

// Classify what is running NOW on a breaker. Does not save anything.
// Returns { status, ... } with status OK | LEARNING | NO_RECENT_DATA | NO_LOAD | INSUFFICIENT_DATA.
async function classifyRecent(db, { userId, breakerId, minutes = liveConfig().windowMinutes, model }) {
  const m = model === undefined ? await latestModel(db, userId) : model;
  if (!m) return { status: "LEARNING", model: null };

  const r = await db.query(
    `SELECT r.created_at, r.voltage, r.current, r.power, r.power_factor, b.sensor_status
     FROM readings_log r JOIN breakers b ON b.breaker_id = r.breaker_id
     WHERE r.breaker_id = $1 AND r.created_at >= NOW() - make_interval(mins => $2::int)
     ORDER BY r.created_at`,
    [breakerId, minutes]
  );
  const rows = r.rows;
  const last = rows[rows.length - 1];
  if (last && (last.sensor_status === "error" || last.sensor_status === "offline")) {
    return { status: "NO_RECENT_DATA", reason: "SENSOR_FAULT", model: m };
  }
  if (!last || Date.now() - new Date(last.created_at).getTime() > STALE_READING_MS) {
    return { status: "NO_RECENT_DATA", model: m };
  }

  // Don't guess while the load is still changing (e.g. the first reading or two after switch-on):
  // the window would mix "before" and "after" and produce a wrong, confident-looking guess.
  const last3 = rows.slice(-3).map((x) => Number(x.power));
  if (last3.length === 3) {
    const spread = Math.max(...last3) - Math.min(...last3);
    if (spread > Math.max(FEATURE_DEFAULTS.onsetMinDeltaW, 0.15 * Math.max(...last3))) {
      return { status: "INSUFFICIENT_DATA", reason: "LOAD_CHANGING", model: m };
    }
  }

  // Only look at the load running now: readings since the last power step.
  const recent = recentEventWindow(rows);
  const ev = extractApplianceEvent(recent.rows);
  const window = {
    from: recent.rows.length ? new Date(recent.rows[0].t).toISOString() : null,
    to: new Date(last.created_at).toISOString(),
    samples: recent.rows.length,
    last_step: recent.step,
    last_step_at: recent.step_at,
  };
  const nowPower = median(rows.slice(-2).map((x) => Number(x.power)));
  if (!ev.ok) {
    if (ev.reason === "NO_LOAD_DETECTED" || nowPower < FEATURE_DEFAULTS.noLoadW) return { status: "NO_LOAD", reason: ev.reason, window, model: m };
    return { status: "INSUFFICIENT_DATA", reason: recent.step ? "LOAD_JUST_CHANGED" : ev.reason, window, model: m };
  }
  if (nowPower - ev.baseline_power_w < FEATURE_DEFAULTS.noLoadW) {
    return { status: "NO_LOAD", reason: "APPLIANCE_TURNED_OFF", window, model: m };
  }

  const p = predictKnn(m.artifact, toVector(ev.features));
  return {
    status: "OK",
    model: m,
    prediction: p,
    reference_evidence: await lookupReferences(db, ev.features.power_w),
    features: ev.features,
    onset_detected: ev.onset_detected,
    window,
    measured_at: new Date(last.created_at),
    power_w: Number(last.power),
  };
}

async function savePrediction(db, { userId, breakerId, result, source }) {
  const p = result.prediction;
  const saved = await db.query(
    `INSERT INTO ml_predictions (user_id, breaker_id, model_id, appliance_label, confidence, is_unknown, unknown_reason,
                                 features, window_from, window_to, source, measured_at, power_w, reference_evidence)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14::jsonb)
     RETURNING *`,
    [userId, breakerId, result.model.id, p.label, p.confidence, p.is_unknown, p.reason, JSON.stringify(result.features),
      result.window.from, result.window.to, source, result.measured_at, result.power_w, JSON.stringify(result.reference_evidence || null)]
  );
  return saved.rows[0];
}

async function latestSavedGuess(db, breakerId) {
  const r = await db.query(
    `SELECT p.*, m.model_version FROM ml_predictions p LEFT JOIN ml_models m ON m.id = p.model_id
     WHERE p.breaker_id = $1 ORDER BY p.predicted_at DESC, p.id DESC LIMIT 1`,
    [breakerId]
  );
  return r.rows[0] || null;
}

function isFresh(row, seconds) {
  return Boolean(row) && Date.now() - new Date(row.predicted_at).getTime() <= seconds * 1000;
}

// A recent prediction is not current if it describes a different load. Missing
// power metadata cannot establish compatibility and must trigger a new guess.
function matchesCurrentLoad(guess, currentPowerW) {
  if (!guess || guess.power_w == null || currentPowerW == null) return false;
  const previous = Number(guess.power_w);
  const current = Number(currentPowerW);
  return Number.isFinite(previous) && Number.isFinite(current) &&
    previous >= FEATURE_DEFAULTS.noLoadW && current >= FEATURE_DEFAULTS.noLoadW &&
    Math.abs(current - previous) <= Math.max(FEATURE_DEFAULTS.onsetMinDeltaW, 0.25 * Math.max(current, previous));
}

// Called for every stored reading. Classifies at most once per interval and saves the guess.
// Returns the freshest usable guess (new or recently saved) or null. Never throws: a failure
// here must not lose the reading.
async function classifyLive(db, breaker, currentPowerW = null) {
  const cfg = liveConfig();
  if (!cfg.enabled) return null;
  try {
    const model = await latestModel(db, breaker.user_id);
    if (!model) return null;
    const previous = await latestSavedGuess(db, breaker.breaker_id);
    // Re-use the last guess inside the interval, unless the load clearly changed since then.
    if (previous && previous.source === "live" && cfg.intervalSeconds > 0 &&
        String(previous.model_id) === String(model.id) && isFresh(previous, cfg.intervalSeconds) &&
        matchesCurrentLoad(previous, currentPowerW)) {
      return previous;
    }
    const result = await classifyRecent(db, { userId: breaker.user_id, breakerId: breaker.breaker_id, model });
    if (result.status !== "OK") return null;
    const saved = await savePrediction(db, { userId: breaker.user_id, breakerId: breaker.breaker_id, result, source: "live" });
    return { ...saved, model_version: result.model.model_version };
  } catch (err) {
    console.error("Live appliance classification error:", err.message);
    return null;
  }
}

module.exports = {
  CONFIDENCE_METHOD,
  liveConfig,
  latestModel,
  classifyRecent,
  savePrediction,
  latestSavedGuess,
  classifyLive,
  isFresh,
  matchesCurrentLoad,
};
