# Two-breaker live integration checkpoint — 2026-12-02

Firmware: `pzem-v1-dual-demo-6`. Local frontend: `127.0.0.1:5183`, authenticated to the existing Railway backend and unchanged Demo Panel mapping. No firmware upload, reset, model retraining, Git commit/push, or hosted code deployment occurred during these tests.

## Verified command routes

Both logical breakers rejected real disarmed ON requests with `Demo session not armed`, reported OFF, and showed the correct firmware acknowledgment in the dashboard. Capture: 58/58 HTTP 200.

After local healthy/OFF arming, breaker 1's bulb ON request was APPLIED. Meter 1 measured approximately 60.2–60.3 W / 0.51 A / PF 1.00; meter 2 stayed at zero load and GPIO23 stayed LOW. Automatic OFF returned meter 1 to zero. The control log reported automatic OFF at 30,470 ms; this was a delayed control/log observation and does not independently measure the hardware timer's exact cutoff instant.

Breaker 2's ON command `e999dfb4-2c9e-4b46-8436-a5aae8aeee32` was APPLIED at 01:36:43 EST, with GPIO1 OFF and GPIO2 ON. Automatic OFF was logged at exactly 30,000 ms. Breaker 1 stayed OFF with zero load. The dashboard subsequently showed breaker 2 OFF and no active load. Capture: 58/58 HTTP 200, 30 sampling intervals of 3000–3001 ms, healthy meters/journals/timers, no observed crash/reset.

Separate explicit OFF checks also passed:

| Channel | ON command | OFF command | ACK outcome |
| --- | --- | --- | --- |
| 2 | `9b461c4f-7632-4667-94aa-8037b4780ffa` | `0d54223f-ffd8-4ccb-a778-95d47a9971d4` | ON and OFF APPLIED; sibling GPIO OFF |
| 1 | `405fe93f-fe0d-42fe-86db-c0f8387779b8` | `bdfce016-1126-4512-bc39-4ea227262426` | ON and OFF APPLIED; sibling GPIO OFF |

The explicit-OFF capture saw 82/82 HTTP 200, healthy meters/journals/timers, no observed crash/reset, and 40 sample intervals of 3000–3132 ms. No automatic cutoff occurred in those cycles because OFF was requested first. Both dashboard command histories showed the new OFF ACKs, and fresh telemetry subsequently reported OFF.

## Fixture clarification and final state

The operator initially answered ready to a request to turn only 24 V OFF. During the later channel-1 check, its meter nevertheless showed 60.8–60.9 W. Further ON tests stopped; explicit OFF was already requested and acknowledged. OFF-only DISARM then succeeded, and fresh exact-profile status verified GPIO25/GPIO23 LOW, DISARMED, both channel states OFF.

The operator subsequently clarified that the 24 V supply had remained ON during the tests, explaining the load readings. These runs must not be described as verified unpowered-coil tests. Breaker 2 had no main load; its coil voltage/current/physical position were not independently measured, and its suppression was not qualified by this test. GPIO and authenticated command routing results stand; no independent physical contact feedback is available.

The operator then explicitly confirmed both PZEM AC and the 24 V supply OFF, USB still connected. No further ON was sent.

## ML and timing limits

Railway model `load-knn-v1-20261202T035625Z` identified the real bulb as `lamp` after stable data arrived. Its 100% nearest-neighbor vote-share was a heuristic agreement score, not a probability or overall accuracy. The later bulb cycle also produced `lamp`; this remains one appliance checked, not a broad validation set. No new training examples were added.

The earlier bulb capture's timing check remains FAILED: maximum interval 3358 ms versus a 3300 ms ceiling. It is preserved in `dual-demo-bulb-live-01-summary.json`. The observation helper now discards pre-session input and supports configurable STATUS/READ intervals; the two later runs used 20 s / 30 s, reducing slow 9600-baud status traffic. Their timing checks passed without a firmware change. This supports serial-observation overhead as a contributor but does not isolate the cause conclusively or replace the failed result.

Still pending: live fan/phone-charger classification, untrained-appliance rejection, loaded meter-2/CT accuracy qualification, and an instrumented strict hardware cutoff measurement. The 30-minute soak remains deferred by the operator. Protection certification, mains safety qualification, and general ML accuracy are not established by these bench results.

## Evidence

- `dual-demo-disarmed-commands-01.log` and `-summary.json`
- `dual-demo-bulb-live-01.log`, `-summary.json`, `-disarm.log`, and `-result.md`
- `dual-demo-channel2-live-01.log` and `-summary.json`
- `dual-demo-manual-off-01.log` and `-summary.json`
- `dual-demo-channel2-manual-off-disarm-01.log`

All evidence remains local. Earlier failed evidence and rollback files are preserved.
