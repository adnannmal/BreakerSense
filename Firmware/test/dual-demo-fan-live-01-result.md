# Live fan classification and local panel fix — 2026-12-02

## Fan result

PASS for this appliance/mode observation. The operator connected the fan to breaker 1 in the enclosed fixture and confirmed both supplies ON, then started the fan at its lowest fixed speed when the bounded window began. The operator confirmed it spun and switched off automatically. Breaker 2 remained unloaded and OFF.

Firmware pzem-v1-dual-demo-6 accepted ON command `e191e671-3f02-481c-8882-a140d4d7c21a` on channel 1. The dashboard showed delivery at 01:50:16 EST and acknowledgment at 01:50:17. Serial reported GPIO1 ON / GPIO2 OFF. Meter 1 initially measured 22.8 W, settling near 21.0–21.3 W, approximately 0.184–0.185 A and PF 0.95–0.96. Serial logged automatic OFF at 30000 ms. The dashboard returned to OFF, then zero current and power. One post-OFF PZEM sample retained the earlier power before later samples returned to zero; this is preserved in the raw log. Meter 2 remained at zero load and GPIO23 LOW.

Railway model `load-knn-v1-20261202T035625Z` identified `fan` while the fan was running. The dashboard showed PREDICTION AVAILABLE by 01:50:31 and subsequently APPLIANCE IDENTIFIED, with measured power 21.2 W. Its 100% heuristic nearest-neighbor vote-share is not a calibrated probability or overall accuracy. No labels were added or model retraining performed. Together with the earlier lamp result, this verifies two appliance types in the present fixture; broader live accuracy remains unmeasured.

The 105-second capture saw 67/67 HTTP 200 responses, healthy meters/journals/timers and no observed crash/reset. Its sampling check FAILED: 35 intervals, minimum 3000 ms, maximum 3448 ms, average 3013.4 ms, against the unchanged 3300 ms ceiling. The outlier occurred before the ON request, following closely spaced ARM/STATUS/READ output. This supports serial observation overhead as a possible cause, but does not establish causality or qualify a 3300 ms worst-case bound.

OFF-only DISARM cleanup passed and fresh exact-profile status verified both GPIOs LOW and disarmed. The operator then confirmed both external supplies OFF, USB connected, and a phone charger attached to a phone that was not fully charged for the next check.

## Duplicate prediction panel fix

Before the fan test, the current dashboard had five visible AI panels accumulated after switching breakers; a reload restored one panel and that fresh view was used for classification. Inspection found AIInsightsPanel and its sibling ApplianceLearningPanel shared the exact same React key in SuccessPage.jsx. Changing selected breaker could therefore retain orphaned panel DOM and stale displayed results.

The local fix prefixes their keys with distinct `insights:` and `learning:` namespaces while retaining the controller/breaker identity portion. No CSS or layout markup changed. After reloading the patched local app, six alternating selections (2, 1, 2, 1, 2, 1) each had exactly one AI prediction heading and one learning heading in the live DOM, with the selected logical breaker ID matching each requested selection. All 36 frontend tests, lint and production build passed. All 14 James CSS files still matched the reviewed original byte-for-byte. The existing >500 kB bundle warning remains.

The observation helper also now schedules its next STATUS/READ after the chosen interval following ARM, avoiding an immediate duplicate slow UART status dump. The timing threshold was not relaxed; earlier failed evidence is preserved. This helper adjustment still needs validation during a subsequent live capture and does not change the installed firmware.

Raw evidence: dual-demo-fan-supply-off-01*, dual-demo-fan-meter-ready-01*, dual-demo-fan-live-01.log/-summary.json/-disarm.log, plus browser observations. The patched source is backed up before installation. No Git commit/push or hosted code deployment occurred.
