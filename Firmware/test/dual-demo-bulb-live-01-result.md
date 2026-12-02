# Live Railway bulb test — 2026-12-02

The operator confirmed the enclosed fixture ready with PZEM AC and 24 V ON, USB connected, a 60 W bulb on breaker 1, and no main load on breaker 2. Firmware was pzem-v1-dual-demo-6. Only breaker 1 received an ON request; no reset or upload occurred.

## Real command and measurements

- Local ARMDEMO succeeded after fresh healthy, unlatched, both-OFF checks.
- Dashboard ON command `9b94cf83-58e6-49e7-bf45-b8e89d239b96` was delivered and acknowledged at 01:31:59 EST: APPLIED, GPIO1 ON, GPIO2 OFF.
- Breaker 1 read approximately 118.9–119.1 V, 0.51 A, 60.2–60.3 W and PF 1.00 while ON. Its energy counter advanced from 0.019 to 0.020 kWh.
- Breaker 2's GPIO stayed LOW in all captured status reports and its meter remained at 0 A / 0 W, with energy 0.033 kWh.
- The dashboard subsequently reported breaker 1 OFF, 0 A / 0 W at 01:32:33 EST, without an intervening remote OFF request.
- Serial logged `[AUTO_OFF] channel=1 elapsed_ms=30470 source=control physical=UNKNOWN`. A status print near the boundary began with GPIO25 HIGH and later read channel 1 GPIO OFF while reporting on_age_ms=29979 from the earlier status timestamp. The independent ESP timer may run during serial printing. This log establishes automatic OFF, but does not provide an instrumented exact physical coil on-duration or qualify a strict 30.000-second hardware cutoff.

## Live ML result

Railway model `load-knn-v1-20261202T035625Z` progressed from waiting for readings, to insufficient stable data, to `lamp`. The dashboard showed PREDICTION AVAILABLE at approximately 01:32:18 and APPLIANCE IDENTIFIED by 01:32:27. Its nearest-neighbor vote-share score was 100%; the UI explicitly describes it as a heuristic agreement score, not a probability. This is one correct real bulb observation, not an overall accuracy measurement or additional training example. No labels were added and the model was not retrained.

## Capture quality and cleanup

The 120-second capture saw 77/77 HTTPS responses HTTP 200, healthy meters/journals/timers, and no observed crash/reset. Its strict sampling check DID NOT PASS: the maximum interval was 3358 ms against a 3300 ms test ceiling; 40 intervals averaged 3011.625 ms, minimum 3000 ms. Keep that failure visible. Frequent 9600-baud status output is a possible contributor, but the cause is not isolated by this run.

After capture, OFF-only DISARM cleanup succeeded. Fresh status verified the exact demo profile DISARMED and GPIO25/GPIO23 LOW; both channel statuses were OFF. The external supplies had not yet been confirmed OFF. Physical bulb illumination/extinction still awaits the operator's observation, and independent physical contact feedback is unavailable.

Evidence: `dual-demo-bulb-live-01.log`, `dual-demo-bulb-live-01-summary.json`, `dual-demo-bulb-live-01-disarm.log`, and observed signed-in dashboard state. No Git commit, push, or hosted code deployment occurred. Powered breaker-2 operation, loaded meter-2 accuracy, and additional live ML appliance validation remain pending.
