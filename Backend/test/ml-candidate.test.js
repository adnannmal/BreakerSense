// Local candidate tooling: raw-quality quarantine, whole-session/day splits, honest evaluation.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { extractApplianceEvent } = require("../ml/features");
const { auditSessions, planSplit, evaluateCandidate } = require("../ml/candidate");
const { trainKnn } = require("../ml/classifier");

const DAY = 86400_000;
function session(id, label, watts, pf, day, { zerosOnly = false, noise = 0.02, extra = {} } = {}) {
  const t0 = Date.UTC(2026, 11, 1) + day * DAY + id * 1000;
  const readings = [];
  const n = 25;
  for (let i = 0; i < n; i++) {
    const on = i >= 5 && i < 20;
    let p = on ? watts * (1 + noise * Math.sin(i * 7 + id)) : 0;
    if (zerosOnly) p = i === 6 ? 24.5 : 0;
    readings.push({ recorded_at: new Date(t0 + i * 3000).toISOString(), voltage: 120, current: p / 120 / pf || 0, power: p, power_factor: p ? pf : 0 });
  }
  return { session_id: String(id), appliance_label: label, status: "COMPLETE", quality: "OK", started_at: new Date(t0).toISOString(), breaker_id: "b1", readings, ...extra };
}

test("the fan #3 pattern (seven zeros and one 24.5 W sample) is no longer a usable recording", () => {
  const s = session(3, "fan", 0, 1, 0, { zerosOnly: true });
  s.readings = s.readings.slice(0, 8);
  const ev = extractApplianceEvent(s.readings);
  assert.equal(ev.ok, false);
  const { usable, quarantine } = auditSessions([s]);
  assert.equal(usable.length, 0);
  assert.match(quarantine[0].reasons.join(" "), /cached quality OK disagrees/);
  assert.equal(quarantine[0].zero_power_samples, 7);
});

test("simulated, discarded and manifest-excluded recordings are quarantined, never deleted", () => {
  const { usable, quarantine } = auditSessions(
    [session(1, "lamp", 60, 1, 0, { extra: { is_simulated: true } }), session(2, "lamp", 60, 1, 0, { extra: { status: "DISCARDED" } }), session(4, "lamp", 60, 1, 0)],
    { 4: { exclude: true, reason: "breaker 2 wiring check" } }
  );
  assert.equal(usable.length, 0);
  assert.equal(quarantine.length, 3);
});

function dataset() {
  const out = [];
  let id = 100;
  for (let day = 0; day < 4; day++) {
    for (let r = 0; r < 2; r++) {
      out.push(session(id++, "lamp", 60, 1.0, day));
      out.push(session(id++, "fan", 22, 0.95, day));
      out.push(session(id++, "charger", 7, 0.58, day));
    }
  }
  out.push(session(id++, "purifier", 35, 0.75, 2)); // unseen appliance on validation day
  out.push(session(id++, "heater", 900, 1.0, 3)); // unseen appliance on test day
  return out;
}

test("day-held-out split never puts one recording, day or unseen appliance in both train and test", () => {
  const { usable } = auditSessions(dataset());
  const split = planSplit(usable, {}, { openSetLabels: ["purifier", "heater"] });
  assert.equal(split.method, "by_day");
  const ids = (xs) => new Set(xs.map((e) => e.session_id));
  const train = ids(split.train);
  for (const e of [...split.validation, ...split.test]) assert.ok(!train.has(e.session_id));
  assert.ok(split.train.every((e) => e.day !== split.test_day && e.day !== split.validation_day));
  assert.ok(!split.train.some((e) => ["purifier", "heater"].includes(e.label)));
});

test("candidate is tuned on validation, scored once on test, and compared against the current model with leakage flagged", () => {
  const { usable } = auditSessions(dataset());
  const split = planSplit(usable, {}, { openSetLabels: ["purifier", "heater"] });
  const leakyCurrent = trainKnn(usable.filter((e) => ["lamp", "fan", "charger"].includes(e.label)));
  const report = evaluateCandidate(split, { currentArtifact: leakyCurrent });
  assert.deepEqual(report.labels, ["charger", "fan", "lamp"]);
  assert.equal(report.unknown_selection.method, "grid search on validation");
  assert.equal(report.candidate_test.known.n, 6);
  assert.ok(report.candidate_test.known.accuracy >= 0.8);
  assert.ok(report.candidate_test.known.per_class.lamp);
  assert.equal(report.candidate_test.open_set.n, 1);
  assert.ok(report.current_model_test.leaked_test_sessions.length > 0);
  assert.match(report.current_model_test.note, /inflated/);
  assert.ok(report.warnings.some((w) => /only \d training recordings/.test(w)), "small-sample warning");
});

test("fewer than three capture days refuses to invent a test set", () => {
  const { usable } = auditSessions(dataset().filter((s) => s.started_at < "2026-12-03"));
  const split = planSplit(usable);
  assert.equal(split.method, "insufficient_days");
  assert.equal(split.test.length, 0);
  assert.match(evaluateCandidate(split).warnings.join(" "), /No untouched test sessions/);
});

test("reserved unseen labels never enter fallback training or conflicting manifest training", () => {
  const { usable } = auditSessions([session(1, "lamp", 60, 1, 0), session(2, "fan", 22, 1, 0), session(3, "purifier", 7, 0.6, 0)]);
  const options = { openSetLabels: ["purifier"] };
  assert.deepEqual(evaluateCandidate(planSplit(usable, {}, options)).labels, ["fan", "lamp"]);
  const manifest = { 1: { split: "train" }, 2: { split: "train" }, 3: { split: "train" } };
  assert.throws(() => planSplit(usable, manifest, options), /Reserved open-set appliance/);
  manifest[3].split = "test";
  const report = evaluateCandidate(planSplit(usable, manifest, options));
  assert.equal(report.candidate_test.open_set.n, 1);
  assert.deepEqual(report.labels, ["fan", "lamp"]);
});

test("duplicate or missing recording IDs fail before auditing, splitting or scoring", () => {
  const one = session(1, "lamp", 60, 1, 0);
  assert.throws(() => auditSessions([one, structuredClone(one)]), /duplicate recording session ID/);
  const missing = { ...one }; delete missing.session_id;
  assert.throws(() => auditSessions([missing]), /nonempty session ID/);
  const { usable } = auditSessions([one, session(2, "fan", 22, 1, 0)]);
  assert.throws(() => planSplit([...usable, usable[0]]), /duplicate recording session ID/);
  assert.throws(() => evaluateCandidate({ train: usable, validation: [], test: [usable[0]] }), /duplicate recording session ID/);
});
