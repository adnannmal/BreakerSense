# Public appliance reference database

This adds source-backed suggestions to the backend. It does not retrain or replace a user's existing appliance classifier, change its label/confidence, create labeled user recordings, change the frontend layout, or operate hardware.

## Data and size

The selected [Tracebase](https://github.com/areinhardt/tracebase/blob/master/README.md) snapshot contains 101 verified CSV files, about 114.8 MB and 3,779,659 raw measurements. It covers 43 upstream appliance categories. Two selected reference traces lacked enough above-threshold samples and were excluded. The packaged catalogue contains **58 power signatures across 41 usable source categories**, approximately **96 KB**. Its source/split manifest is about **44 KB**. The 3.1 MB held-out window file, raw traces and embedded database stay under `.local-data/`, excluded by `Backend/.gitignore`.

The catalogue stores distributions, rather than millions of timestamped rows, so each prediction can query a small indexed table. All files are pinned to upstream revision `8e7cd45749dda8e7adef6e5eada526aa859a2193`. Original paths, Git blob hashes, category, licence, attribution and missing-feature metadata are retained. Source data came from historical measurements in Darmstadt, Germany. The raw second column supplies measured watts; current, power factor and startup features are never invented.

See [licence and attribution](../data/TRACEBASE_LICENSE.md). Keep the derived data attribution/licence in a manual push.

## Database and deployment

Additive migration **010_appliance_references** creates `ml_appliance_reference_sources` and `ml_appliance_references`, adds nullable `ml_predictions.reference_evidence`, and seeds the packaged 58-row catalogue inside the migration transaction. Starting the backend after a manual push/deployment runs the normal migration runner; **no runtime download or separate Railway import is required**. Existing users, models, learning sessions and telemetry are preserved. The seed runs once, and its versioned source key/checksum prevents accidental changes under the same catalogue identity.

The migration and integration tests run against isolated local PostgreSQL/PGlite databases. No Railway database/model or hosted deployment was changed while developing this feature. You must push/deploy the backend changes yourself before Railway uses the references. All new code/data files, including `008`, `references.js`, `importReferences.js` and the catalogue JSON, must travel together.

The local-only CLI uses an embedded PGlite database and deliberately ignores `DATABASE_URL`. From `Backend`:

```powershell
node scripts/appliance-references.js import
node scripts/appliance-references.js lookup --power 63
```

The default persistent database is `Backend/.local-data/appliance-reference-v2`. `--db` accepts a local directory. PGlite is an existing development dependency; install development dependencies for this offline CLI. Production startup seeding uses the normal `pg` connection and does not require PGlite.

## Prediction contract

Each newly computed trained prediction looks up the extracted appliance's **added power** in the reference tables. Supporting evidence is saved with that prediction and appears in:

- `GET /api/ml/breakers/:breaker_id/prediction` as `reference_evidence`;
- `GET /api/ml/breakers/:breaker_id/current-guess` at the top level and inside `guess`;
- saved prediction history entries.

The existing live-classification throttle still reuses a compatible saved guess inside its configured interval. It reuses that guess's evidence rather than querying again for every 3-second reading. A reference-query failure is represented as `UNAVAILABLE` and does not discard telemetry or a trained prediction.

Two authenticated read-only endpoints are also available:

```text
GET /api/ml/appliance-references?power_w=63
GET /api/ml/breakers/:breaker_id/reference-guess?minutes=3
```

The first performs a generic catalogue lookup. The second uses the caller's own breaker readings and works even before a personal model exists. It applies sensor-fault, freshness, stable-load, no-load and ownership checks. Its `appliance_label` and `confidence` remain null; possible types live under `reference_evidence.candidates`.

`AMBIGUOUS` means several types overlap, `POSSIBLE_MATCH` means one reference type overlaps, and `NO_MATCH`, `NO_LOAD`, `CATALOG_EMPTY` or `UNAVAILABLE` describe other conditions. Neither a single candidate nor its `reference_overlap_score` establishes appliance identity. The score is the fraction of source samples falling into overlapping power bins, **not a probability**. At most five candidates are returned, with `total_candidates` recording how many actually overlap. Duplicate/longer traces do not give a label extra votes.

The current frontend does not render these new optional fields. James can consume them without changing the established trained-prediction contract. No UI redesign is part of this change.

## Evaluation and limits

References were derived from observed 3-second median buckets without filling gaps, excluding samples below 1.5 W. These above-threshold samples can include standby modes; operating mode is not independently labeled. The broad 5th–95th percentile ranges and histograms represent observed source usage, not nameplate ratings or guaranteed ranges. There are no measured PF/current fields in this dataset, and no assumption that 2011-era devices match today's hardware.

The lookup rule was fixed before evaluation: overlapping observed power bins within max(2.5 W, 20% of measured power), ranked by within-trace histogram support. Held-out files were not imported. Evaluation used **50,678 windows from 41 selected held-out files** (39 had eligible windows). The first suggested label matched the source label in **16.0%** of windows; the correct label appeared in the first five in **45.4%**. Every evaluated window had multiple possible types. Mean per-trace rates were 18.5% first-candidate match and 51.7% top-five coverage. Results are in `test/reports/public-reference-evaluation.json`, including within-category source-meter holdouts separately from same-meter/day holdouts. Source meter IDs do not prove distinct physical appliance identities.

These are public-data suggestion-coverage figures, not accuracy of the trained model or current PZEM fixture. They do not establish an accuracy improvement. For example, the fixture's approximately 63 W observation lists lamp first, alongside refrigerator, TV and other possibilities. Around 19–21 W, the public references also match laptops and other electronics. The trained fan/phone-charger recordings remain necessary. A PlayStation 3 reference does not identify an Xbox Series X; unrepresented purifier/fan operating modes need real labeled recordings. Multiple simultaneously changing loads cannot be separated by this power-only lookup.

## Reproduce locally

The raw cache and held-out windows were downloaded/copied locally. To regenerate from the pinned manifest, from `Backend`:

```powershell
python scripts/reference-data/download.py
node scripts/reference-data/build-catalog.mjs
node scripts/appliance-references.js import
node scripts/reference-data/evaluate.cjs
```

The downloader verifies each raw file's Git blob hash. Rebuilding the catalogue is explicit; it never runs on server startup. Changes to the catalogue contents require a new versioned source key before reimport, rather than silently changing an existing source identity.

Tests:

```powershell
node --test --test-concurrency=1 --test-timeout=120000 test/appliance-references.test.js test/integration/appliance-references.test.js test/ml-appliance.test.js test/integration/live-ml.test.js test/integration/migration.test.js test/integration/ml.test.js
```

Validation covers automatic seeding, repeat migrations/imports, immutability, source attribution, malformed data, ambiguity, no-load/stale/sensor-fault handling, user isolation, saved evidence, unchanged trained labels, and the existing ML/telemetry behavior. Synthetic fixtures in API tests establish behavior, not measured appliance accuracy.

The earlier local prototype used migration 8 for references. Its local database is retained, but must not be reused with the current migration sequence: main uses 8 for alerts and 9 for panels. The local CLI now defaults to a fresh `appliance-reference-v2` directory. Railway has not been changed by this local preparation.
