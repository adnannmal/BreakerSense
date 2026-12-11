// Local candidate-model tooling (pure functions: no database, no network, no promotion).
//
//   auditSessions   re-scores every recording from its RAW readings (cached quality is not
//                   trusted) and proposes a quarantine list with reasons. Nothing is deleted.
//   planSplit       whole-session split into train / validation / test. A manifest can pin
//                   sessions to splits; otherwise the most recent capture DAY is the test set
//                   and the day before it is validation (no adjacent-sample leakage possible).
//   evaluateCandidate
//                   1) picks Unknown settings (min vote share, distance margin) on VALIDATION only
//                   2) retrains on train+validation with those settings
//                   3) evaluates ONCE on the untouched test sessions: known accuracy, per-class
//                      precision/recall, macro-F1, confusion matrix, open-set rejection and
//                      false acceptance
//                   4) evaluates the current production artifact on the same test sessions and
//                      flags any test session the production model was trained on (leakage)
//
// Each recording is one independent trial. Repeated live polls of one run are not trials, and
// simulated or failed captures are never counted as real accuracy.

const { extractApplianceEvent, toVector } = require("./features");
const { trainKnn, predictKnn } = require("./classifier");
const { summarize, summarizeOpenSet } = require("./evaluate");

const VOTE_SHARES = [0.5, 0.6, 0.7, 0.8];
const MARGINS = [1.0, 1.25, 1.5, 2.0];

function dayOf(s) {
  return s.started_at ? new Date(s.started_at).toISOString().slice(0, 10) : "unknown-day";
}

function requireUniqueIds(examples, where) {
  const seen = new Set();
  for (const example of examples) {
    const raw = example.session_id ?? example.id;
    if ((typeof raw !== "string" && typeof raw !== "number") ||
        (typeof raw === "number" && !Number.isSafeInteger(raw)) || !String(raw).trim())
      throw new Error(`${where}: every recording needs a nonempty session ID`);
    const id = String(raw);
    if (seen.has(id)) throw new Error(`${where}: duplicate recording session ID ${id}`);
    seen.add(id);
  }
}

// sessions: export format (GET /api/ml/dataset/export .sessions); manifest: { [session_id]: meta }
function auditSessions(sessions, manifest = {}) {
  requireUniqueIds(sessions, "Dataset");
  const usable = [];
  const quarantine = [];
  for (const s of sessions) {
    const id = String(s.session_id ?? s.id);
    const meta = manifest[id] || {};
    const ev = extractApplianceEvent(s.readings || []);
    const reasons = [];
    if (s.status && s.status !== "COMPLETE") reasons.push(`status ${s.status}`);
    if (s.is_simulated) reasons.push("simulated (never counted as real accuracy)");
    if (meta.exclude) reasons.push(`manifest: ${meta.reason || "excluded"}`);
    if (!ev.ok) reasons.push(`raw readings fail: ${ev.reason}${ev.loaded_samples !== undefined ? ` (${ev.loaded_samples}/${ev.window_samples} loaded samples)` : ""}`);
    if (s.quality === "OK" && !ev.ok) reasons.push("cached quality OK disagrees with raw re-evaluation");
    const zeros = (s.readings || []).filter((r) => Number(r.power) === 0).length;
    const entry = {
      session_id: id,
      appliance_label: s.appliance_label,
      breaker_id: s.breaker_id,
      day: dayOf(s),
      samples: (s.readings || []).length,
      zero_power_samples: zeros,
      cached_quality: s.quality ?? null,
      raw_quality: ev.ok ? "OK" : ev.reason,
      features: ev.ok ? ev.features : null,
      provenance: meta.provenance || null,
      state: meta.state || null,
    };
    if (reasons.length) quarantine.push({ ...entry, reasons });
    else usable.push({ ...entry, label: meta.label || s.appliance_label, vector: toVector(ev.features) });
  }
  return { usable, quarantine };
}

// Returns { train, validation, test, method }. Each item keeps its session_id.
function planSplit(examples, manifest = {}, { openSetLabels = [] } = {}) {
  requireUniqueIds(examples, "Split input");
  const open = new Set(openSetLabels);
  const pinned = examples.some((e) => manifest[e.session_id]?.split);
  if (pinned) {
    const conflict = examples.find((e) => manifest[e.session_id]?.split === "train" && open.has(e.label));
    if (conflict) throw new Error(`Reserved open-set appliance ${conflict.label} cannot be assigned to training (session ${conflict.session_id})`);
    const by = (name) => examples.filter((e) => manifest[e.session_id]?.split === name);
    return { train: by("train"), validation: by("validation"), test: by("test"), method: "manifest" };
  }
  const days = [...new Set(examples.map((e) => e.day))].sort();
  if (days.length < 3) {
    return { train: examples.filter((e) => !open.has(e.label)), validation: [], test: [], method: "insufficient_days", note: `Need recordings on at least 3 distinct days for a day-held-out split (have ${days.length}); pin splits with a manifest instead.` };
  }
  const testDay = days[days.length - 1];
  const valDay = days[days.length - 2];
  return {
    // Open-set (unseen) appliances never enter training.
    train: examples.filter((e) => e.day !== testDay && e.day !== valDay && !open.has(e.label)),
    validation: examples.filter((e) => e.day === valDay),
    test: examples.filter((e) => e.day === testDay),
    method: "by_day",
    test_day: testDay,
    validation_day: valDay,
  };
}

function predictWith(model, examples) {
  return examples.map((e) => {
    const p = predictKnn(model, e.vector);
    return { actual: e.label, predicted: p.label, session_id: e.session_id, reason: p.reason, confidence: p.confidence };
  });
}

function score(pairs, labels) {
  const known = pairs.filter((p) => labels.includes(p.actual));
  const open = pairs.filter((p) => !labels.includes(p.actual));
  const k = summarize(known, labels);
  const o = summarizeOpenSet(open);
  return { known: k, open_set: o, false_acceptance_rate: o ? Math.round((1 - o.unknown_detection_rate) * 1000) / 1000 : null };
}

function selectionScore(s) {
  // Validation objective: macro-F1 on known appliances, plus unknown rejection when open-set
  // validation recordings exist. Ties favour the stricter (safer) setting.
  const f1 = s.known.macro_f1 ?? 0;
  return s.open_set ? 0.5 * f1 + 0.5 * s.open_set.unknown_detection_rate : f1;
}

function evaluateCandidate(split, { k = 3, currentArtifact = null } = {}) {
  requireUniqueIds([...split.train, ...split.validation, ...split.test], "Train/validation/test split");
  const labels = [...new Set(split.train.map((e) => e.label))].sort();
  const warnings = [];
  if (labels.length < 2) throw new Error("Need at least two trained appliance labels for a candidate");
  for (const l of labels) {
    const n = split.train.filter((e) => e.label === l).length;
    if (n < 5) warnings.push(`${l}: only ${n} training recordings (plan is 5-10 independent recordings per class/state)`);
  }
  if (!split.test.length) warnings.push("No untouched test sessions: no fresh accuracy can be reported.");
  if (!split.test.some((e) => !labels.includes(e.label))) warnings.push("No genuinely unseen appliance in the test set: Unknown rejection is not measured.");

  // 1) choose Unknown settings on validation only
  let chosen = { minVoteShare: 0.6, unknownMargin: 1.5, validation: null, method: "default (no validation data)" };
  if (split.validation.length) {
    let best = null;
    for (const minVoteShare of [...VOTE_SHARES].reverse()) {
      for (const unknownMargin of MARGINS) {
        const model = trainKnn(split.train, { k, minVoteShare, unknownMargin });
        const s = score(predictWith(model, split.validation), labels);
        const v = selectionScore(s);
        if (!best || v > best.v + 1e-9) best = { v, minVoteShare, unknownMargin, s };
      }
    }
    chosen = { minVoteShare: best.minVoteShare, unknownMargin: best.unknownMargin, validation: best.s, method: "grid search on validation" };
  }

  // 2) final candidate on train + known validation sessions
  const fitSet = [...split.train, ...split.validation.filter((e) => labels.includes(e.label))];
  const candidate = trainKnn(fitSet, { k, minVoteShare: chosen.minVoteShare, unknownMargin: chosen.unknownMargin });

  // 3) one evaluation on test
  const candidateTest = split.test.length ? score(predictWith(candidate, split.test), labels) : null;

  // 4) current production model on the same test sessions
  let current = null;
  if (currentArtifact) {
    const trainedOn = new Set((currentArtifact.examples || []).map((e) => String(e.session_id)));
    const leaked = split.test.filter((e) => trainedOn.has(String(e.session_id))).map((e) => e.session_id);
    const curLabels = currentArtifact.labels || [];
    current = {
      labels: curLabels,
      leaked_test_sessions: leaked,
      note: leaked.length ? "The current model was trained on some test sessions: its score on them is inflated." : null,
      test: split.test.length ? score(predictWith(currentArtifact, split.test), curLabels) : null,
    };
  }

  return {
    labels,
    k,
    unknown_selection: chosen,
    sessions: {
      train: split.train.map((e) => e.session_id),
      validation: split.validation.map((e) => e.session_id),
      test: split.test.map((e) => e.session_id),
    },
    candidate_test: candidateTest,
    current_model_test: current,
    warnings,
    candidate,
    disclaimer: "k-NN vote share is a heuristic agreement score, not a calibrated probability. Metrics are per recording session.",
  };
}

module.exports = { auditSessions, planSplit, evaluateCandidate, dayOf };
