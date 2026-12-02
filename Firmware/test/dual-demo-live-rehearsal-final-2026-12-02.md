# Live Railway rehearsal — final checkpoint, 2026-12-02

## Result and operator decision

The live controller/telemetry paths worked in the tested fixture, and the three trained appliance types produced the expected labels. The untrained air purifier was incorrectly labeled phone charger. Unknown rejection therefore FAILED this live test. The operator explicitly chose **Keep the current Railway model** after reviewing a locally prepared correction. No recording was discarded and no model retraining/promotion was performed during these live validation runs.

Current Railway model remains `load-knn-v1-20261202T035625Z`, with 17 examples and labels fan, lamp, phone charger. The displayed 100% match is heuristic nearest-neighbor vote-share, not calibrated confidence or general accuracy. The model's small internal holdout result does not override the observed open-set failure.

| Actual appliance | Observed live label | Outcome |
| --- | --- | --- |
| 60 W bulb | lamp | Correct in the observed bounded cycle |
| Fan at lowest fixed speed | fan | Correct; operator confirmed spinning and automatic shutoff |
| Charger attached to phone | phone charger | Correct after the charging ramp stabilized |
| Air purifier at lowest fixed speed | phone charger | **Incorrect; expected Unknown** |

This is a small functional rehearsal, not a population accuracy estimate. The purifier observation is retained as failed evaluation data and was not added to training.

## Purifier hardware and network evidence

The initial expected-supply-OFF observation did not match because both PZEMs were already healthy and powered. GPIO25/GPIO23 were nevertheless LOW and disarmed. The operator subsequently explicitly confirmed both supplies ON and the purifier OFF before arming.

Firmware pzem-v1-dual-demo-6 accepted channel-1 ON command `6347abea-1838-44d3-aa4d-884e7e5d1ebb`. The dashboard showed delivered and acknowledged at 02:12:27 EST. It reported GPIO1 ON / GPIO2 OFF. Meter 1 progressed from standby/startup values to 7.1 W, then approximately 6.9 W, 0.098–0.099 A, PF 0.58–0.59. Meter 2 remained unloaded and GPIO23 stayed LOW in captured status/command reports.

Railway first reported insufficient data during the ramp, then displayed APPLIANCE IDENTIFIED: phone charger at 02:12:56, with the current model ID and approximately 6.9 W. The operator confirmed the purifier ran at its lowest fixed speed and stopped automatically. Serial logged automatic OFF at 30000 ms. Dashboard telemetry returned to OFF, 0 A / 0 W, and No active load.

The 105-second capture passed all helper readiness/network/timing checks: 68/68 HTTP 200 replies, healthy meters/journals/timers, no observed crash/reset, and 35 sampling intervals of 3000–3002 ms (mean 3000.686 ms). OFF-only DISARM cleanup succeeded; fresh exact-profile status verified both GPIOs LOW and disarmed. The operator then confirmed both external supplies OFF with USB connected.

A final 15-second STATUS/READ-only check after that confirmation passed: both GPIOs LOW, DISARMED, both meter states unavailable as expected with AC OFF, journals/timers ready, no observed reset, and 9/9 HTTP 200. No ARM or ON was sent in that check.

These results establish reported GPIO behavior and metering in the tested fixture, not independent contact-position feedback or a calibrated physical cutoff duration.

## Likely cause of the classifier failure

An earlier Railway export contains legacy fan recording **session #3**, dated Nov 22. It was marked COMPLETE / quality OK but has seven 0 W samples followed by only one 24.5 W sample. Feature extraction accepts that sequence without a confirmed onset and produces average power 3.06 W, PF 0.124 and power variation 2.8284 (clipped to 2 in the feature vector). This is not a sustained fan recording comparable to the five verified low-speed fan examples at approximately 21–22 W.

The classifier scales distances using pooled within-label variation. A local reproduction adding the two legacy accepted examples to the frozen verified 15 widened the feature scales substantially and changed the captured purifier from Unknown to phone charger with vote-share 1. This reproduces the failure mechanism. It is an approximate reproduction: Railway trained from its server-side copies of the 15 windows, so the reconstructed 17-example artifact differs slightly. Saved Railway metadata reports unknown distance 6.0638; the approximate reconstruction reports 5.7929. Exact current Railway feature distances were not retrieved.

The unchanged frozen 15-example model returned Unknown for all six usable purifier ON prefixes reconstructed from serial values. A candidate excluding only legacy fan #3, while retaining the valid legacy lamp example, contained 16 examples and passed:

- all 6 known-appliance frozen regression recordings;
- all 5 frozen untrained-purifier regression recordings;
- the final stable ON-window replay from each of the four current live captures, including Unknown for the purifier.

No thresholds, labels, frozen code or frozen raw recordings were modified. These are local regression rechecks after diagnosing the live failure, not fresh blind validation. Candidate results do not describe the unchanged Railway model. The candidate was **not applied**, per the operator's decision. A future correction would require excluding the bad training example, retraining, and fresh live validation; the recording-quality gate also needs review to prevent similarly incomplete events being accepted again.

## Local fixes already verified

The duplicate ML panel bug was fixed in SuccessPage.jsx using distinct React keys for the AI and learning siblings. Six alternating breaker selections each retained exactly one AI and one learning panel. All 36 frontend tests, lint, production build and all 14 byte-identical CSS checks passed. James's layout/design was preserved.

The serial observation helper now supports lower-rate status output, clears pre-session input, and avoids an immediate duplicate STATUS/READ after ARM. The later charger/purifier captures passed 3000–3001 / 3000–3002 ms checks. Earlier bulb/fan outliers of 3358 / 3448 ms remain documented failures; a universal worst-case timing guarantee is not claimed. An OFF-only DISARM cleanup helper and local raw logs/results were added. No firmware change was needed during this ML validation phase.

## Remaining limits

The current model's Unknown handling remains unreliable for the tested purifier. Loaded meter-2/CT accuracy, independent physical contact feedback, an instrumented exact hardware cutoff duration, and broader appliance/mode coverage remain unqualified. The 30-minute soak remains deferred by the operator; no battery/power-path hardware is installed. No safety certification or general ML accuracy claim follows from these bench results.

No Git commit/push, hosted code deployment, credential rotation, device remapping, or energy reset was performed. Both original failed results and rollback files are preserved.

Evidence: per-appliance `dual-demo-*-result.md` reports and raw captures, `dual-demo-purifier-offline-diagnosis-01.json`, `-02.json`, `curated-model-candidate-16.json`, and `dual-demo-final-supplies-off-01*`.
