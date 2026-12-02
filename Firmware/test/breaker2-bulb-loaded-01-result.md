# Breaker 2 loaded bulb test — 2026-12-02

## Electrical/control result: PASS for the observed cycle

The operator explicitly requested ON, confirmed the second bulb's enclosed socket and covered mains terminals, and confirmed 24 V DC ON. The operator reported the second coil uses the same protection as breaker 1; its suppressor type was not independently inspected. Both meters, journals and cutoff timers passed the fresh disarmed/OFF preflight. No firmware upload or reset was performed.

The existing local dashboard was on Demo Panel, logical breaker `esp32-1-ch2`, physical channel 2. Local ARMDEMO passed its healthy/OFF gates. Exactly one fresh Railway ON request, `bf609f31-b7d8-4dc8-b2dd-e0121df77a5a`, was queued. It was delivered and acknowledged at 02:58:16 EST: APPLIED, GPIO1 OFF / GPIO2 ON.

Live PZEM2 and dashboard measurements agreed:

| Reading | Observed result |
| --- | --- |
| Voltage while ON | Approximately 120.4–120.6 V |
| Current while steady | 0.508–0.509 A, displayed 0.51 A |
| Real power | Initial 47.4 W, then 61.3–61.4 W |
| Steady power factor | 1.00 |
| Frequency | Approximately 59.9–60.0 Hz |
| Energy counter | 0.033 → 0.034 kWh |

The accumulated energy counter is coarse and retained; its displayed increment is not a calibrated measurement of energy consumed in this one cycle. The second bulb's exact nameplate rating and an independent reference wattmeter were not confirmed, so no absolute accuracy claim is made.

The primary meter remained at zero load and GPIO25 OFF, while channel 2 carried the bulb load. Serial logged `[AUTO_OFF] channel=2 elapsed_ms=30000 source=control physical=UNKNOWN`. The dashboard subsequently showed OFF, 0 A / 0 W and No active load. The operator confirmed the second bulb lit then went out automatically, with breaker 1 staying OFF. This verifies observed physical bulb switching and independent channel reporting in the tested fixture; independent auxiliary contact-position feedback is not installed.

The 105-second capture passed all helper checks: 68/68 HTTPS responses HTTP 200, both meters/journals/timers healthy, no observed crash/reset, and 35 sample intervals of 3000–3173 ms (mean 3005.514 ms). OFF-only DISARM cleanup passed, and fresh exact-profile status verified GPIO25/GPIO23 LOW and DISARMED. External PZEM AC and 24 V supplies were last confirmed ON; their post-test OFF state was not requested or claimed.

## ML result: incorrect label retained

During the ON window, the Breaker 2 AI panel incorrectly labeled the bulb **fan**, with a 100% heuristic vote-share. This is a failed label observation, not a passed ML check. It does not override the correct measured approximately 61 W electrical reading or control result. The current Railway model was kept unchanged in accordance with the operator's earlier decision; no recording was discarded, no new labeled training example was created and no model was retrained.

The on-demand UI evidence showed only 13.93 W of added real power and 0.091 A of added current, despite the simultaneously displayed approximately 61.3 W / 0.51 A. The inferred subtracted baseline is approximately 47.37 W, matching the 47.4 W partial startup value captured by PZEM2. This suggests the live event window treated part of the same bulb's startup as an existing baseline. The exact deployed cloud source/window was not retrieved, so that remains an inference.

A read-only offline reference replay of the actual channel-2 serial values, using unchanged local frozen feature code and the 15-example reference model, used a 0 W baseline and returned lamp for all seven usable stable ON prefixes. This diagnostic is not the exact 17-example Railway artifact/database window, a deployed fix, or a new blind accuracy result. Original failed cloud evidence is retained.

## Evidence and final state

Evidence: `breaker2-loaded-preflight-01.log/-summary.json`, `breaker2-bulb-loaded-01.log/-summary.json/-disarm.log`, `breaker2-bulb-ml-diagnosis-01.json`, observed signed-in dashboard state and operator confirmation. The dashboard remains on Breaker 2. Both outputs are OFF/disarmed; the bulb is out. No firmware/frontend production code change, Git commit/push, hosted deployment, model change or energy reset occurred.
