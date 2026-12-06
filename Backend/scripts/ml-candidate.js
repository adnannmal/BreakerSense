#!/usr/bin/env node
// Offline candidate builder for the appliance classifier. Reads files only; never calls the API,
// never writes the database, never promotes a model.
//
//   node scripts/ml-candidate.js <dataset-export.json> [--manifest=manifest.json]
//        [--current-model=current-model.json] [--open-set=label1,label2] [--k=3] [--out=dir]
//
//   dataset-export.json   output of GET /api/ml/dataset/export (keep it out of Git)
//   manifest.json         optional { "<session_id>": { "split": "train"|"validation"|"test",
//                         "exclude": true, "reason": "...", "label": "fan-high", "state": "high speed",
//                         "provenance": "Adnan bench 2026-12-08, breaker 1" } }
//   current-model.json    optional production artifact (ml_models.artifact) for comparison
//
// Writes <out>/candidate-report.json, <out>/candidate-artifact.json and <out>/quarantine.json.
// Promotion is a separate, explicitly authorized step (see docs/FAULT_EVENTS_AND_EMAIL.md).

const fs = require("node:fs");
const path = require("node:path");
const { auditSessions, planSplit, evaluateCandidate } = require("../ml/candidate");
const { formatConfusion } = require("../ml/evaluate");

function main() {
  const args = process.argv.slice(2);
  const flags = {};
  const files = [];
  for (const a of args) {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    if (m) flags[m[1]] = m[2] ?? true;
    else files.push(a);
  }
  if (!files[0]) {
    console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 17).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    process.exit(1);
  }
  const dataset = JSON.parse(fs.readFileSync(files[0], "utf8"));
  const manifest = flags.manifest ? JSON.parse(fs.readFileSync(flags.manifest, "utf8")) : {};
  const current = flags["current-model"] ? JSON.parse(fs.readFileSync(flags["current-model"], "utf8")) : null;
  const openSet = typeof flags["open-set"] === "string" ? flags["open-set"].split(",").map((s) => s.trim()) : [];
  const out = path.resolve(flags.out || ".local-data/ml-candidate");

  const { usable, quarantine } = auditSessions(dataset.sessions || [], manifest);
  console.log(`Recordings: ${usable.length} usable, ${quarantine.length} quarantined`);
  for (const q of quarantine) console.log(`  #${q.session_id} ${q.appliance_label}: ${q.reasons.join("; ")}`);

  const split = planSplit(usable, manifest, { openSetLabels: openSet });
  console.log(`Split (${split.method}): train ${split.train.length}, validation ${split.validation.length}, test ${split.test.length}`);
  if (split.note) console.log(`  ${split.note}`);

  const report = evaluateCandidate(split, { k: flags.k ? Number(flags.k) : 3, currentArtifact: current?.artifact || current });
  const { candidate, ...rest } = report;
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "quarantine.json"), JSON.stringify(quarantine, null, 2));
  fs.writeFileSync(path.join(out, "candidate-artifact.json"), JSON.stringify(candidate, null, 2));
  fs.writeFileSync(path.join(out, "candidate-report.json"), JSON.stringify({ generated_at: new Date().toISOString(), split_method: split.method, ...rest }, null, 2));

  if (report.candidate_test) {
    const k = report.candidate_test.known;
    console.log(`\nCandidate on untouched test: accuracy ${k.accuracy} | macro-F1 ${k.macro_f1} | Unknown rate ${k.unknown_rate} | n=${k.n}`);
    console.log(formatConfusion(k.confusion));
    if (report.candidate_test.open_set) console.log(`Unseen appliances rejected as Unknown: ${report.candidate_test.open_set.unknown_detection_rate} (false acceptance ${report.candidate_test.false_acceptance_rate})`);
  }
  if (report.current_model_test?.test) {
    const k = report.current_model_test.test.known;
    console.log(`\nCurrent model on the same test: accuracy ${k.accuracy} | macro-F1 ${k.macro_f1} | n=${k.n}`);
    if (report.current_model_test.note) console.log(`  ${report.current_model_test.note}`);
  }
  if (report.warnings.length) console.log("\nWarnings:\n- " + report.warnings.join("\n- "));
  console.log(`\nWrote ${out}. Nothing was promoted.`);
}

try {
  main();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
