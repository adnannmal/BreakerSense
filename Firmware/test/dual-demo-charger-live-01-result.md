# Live phone charger classification — 2026-12-02

PASS for this appliance/charging-state observation. The operator connected the charger to a phone that was not fully charged, using the enclosed breaker-1 fixture, and confirmed the external supplies ON. The phone screen was requested OFF. Breaker 2 remained unloaded and was not commanded ON.

Fresh readiness capture verified the exact pzem-v1-dual-demo-6 profile, disarmed with both GPIOs LOW, healthy meters/journals/timers, no observed reset, and 9/9 HTTP 200. Local arming then succeeded only after healthy/OFF checks.

Railway ON command `ba404fd7-412c-41f4-9b9f-8717bdbce876` was delivered at 01:58:19 EST and acknowledged by 01:58:21 as APPLIED, GPIO1 ON / GPIO2 OFF. Meter 1 initially showed 3.7 W, ramped through a captured peak of 24.5 W, then settled around 18.7–19.2 W with current approximately 0.28–0.29 A and PF 0.55–0.56. The earlier intermediate comment of approximately 22 W described the then-visible reading; it was not the captured peak.

Railway first withheld a label while the load was changing (INSUFFICIENT DATA). By the 01:58:49 dashboard observation, model `load-knn-v1-20261202T035625Z` reported APPLIANCE IDENTIFIED, `phone charger`, with measured power 19.2 W. Its displayed 100% score is heuristic nearest-neighbor vote-share, not a calibrated probability or general accuracy result. No labeled recording was created and the model was not retrained.

Serial logged channel-1 automatic OFF at 30000 ms. The dashboard subsequently showed output OFF, zero current/power, and NO ACTIVE LOAD, clearing the earlier live label. Meter 2 stayed at zero load and GPIO23 LOW throughout sampled statuses and command reports. Independent physical contact feedback is unavailable.

The 105-second capture passed every helper check: 67/67 HTTP 200, healthy meters/journals/timers, no observed crash/reset, and 35 sample intervals of 3000–3001 ms (average 3000.486 ms). It used the adjusted observer that avoids immediately repeating STATUS/READ after ARM. This successful run does not erase the earlier 3358/3448 ms timing failures or establish a general worst-case bound.

OFF-only DISARM cleanup passed; fresh exact-profile status verified DISARMED and both GPIOs LOW. External supplies were last confirmed ON before the test; their post-test OFF state and the next air-purifier connection remain unconfirmed at this checkpoint. No further ON was sent.

Live known-appliance rehearsal to date:

| Actual appliance/mode | Observed Railway label | Result |
| --- | --- | --- |
| 60 W bulb | lamp | Correct in observed window |
| Fan, lowest fixed speed | fan | Correct; operator confirmed spinning and automatic shutoff |
| Charger with attached phone | phone charger | Correct after charging ramp stabilized |

This is a small functional rehearsal of three appliance types, not an independently powered accuracy study. Air-purifier unknown rejection, other operating modes, loaded meter-2 accuracy and instrumented exact hardware cutoff qualification remain pending. The 30-minute soak remains deferred.

Raw evidence: dual-demo-charger-meter-ready-01.log/-summary.json, dual-demo-charger-live-01.log/-summary.json/-disarm.log, and observed signed-in dashboard state. Local frontend still has exactly one AI prediction panel following the duplicate-key fix. No firmware change/upload/reset, Git commit/push, model retraining, or hosted code deployment occurred in this test.
