# Final dual-breaker demo rehearsal — 2026-12-02

Final operating result: **both channels worked in sequence after the operator tightened wiring**. Both automatic OFF events logged at 30000 ms, breaker 2 displayed approximately 0.51 A / 63 W, and the operator confirmed the physical responses. Both outputs were subsequently verified LOW/disarmed, and the operator confirmed PZEM AC and 24 V OFF with USB/PowerBoost connected. A 3307 ms sample interval still failed the unchanged 3300 ms cadence check during serial status monitoring; this is not an all-checks-pass result. The Wi-Fi result below is limited to an OFF-only instrumented station-loss test.

## Fixture and normal firmware

The operator confirmed PZEM AC and the 24 V coil supply OFF, ESP32 USB/PowerBoost connected, breaker 1 unloaded and the bulb connected to breaker 2. The previously confirmed enclosed fixture was left unchanged. Controller `esp32-1` serves channel 1 (`esp32-1`) and channel 2 (`esp32-1-ch2`) in Demo Panel (id 1).

Normal firmware is `pzem-v1-dual-demo-6`, profile `esp32dev_dual_demo`. Its original application image SHA256 is `4B7A6A9D038B3398321021FB7410899B7C6B75A6BB397ABE6B7652690ACB09E1`. Both outputs start OFF/disarmed. Local arming lasts 300000 ms, each ON is capped at 30000 ms, and the channel cooldown is 5000 ms. Reported output is GPIO state, not independent contact-position feedback.

## Startup check — PASS

The exact original image was restored after the temporary radio probe; esptool verified the upload without erasing NVS. An explicit EN restart was then recorded with both external supplies OFF. All three OLED initializations appeared, both GPIOs remained LOW/disarmed, and meter unavailability was expected with AC OFF. All startup helper checks passed, including 31/31 HTTP 200 responses, sampling cadence, storage and cutoff readiness, and no unexpected reset/crash.

The first startup helper attempt stopped before issuing EN reset because its host-side esptool import omitted the bundled dependency path (`intelhex` unavailable). The helper was corrected to use esptool's `_contrib` directory and the second attempt passed. Both attempts are preserved; the first is a host-tool failure, not a controller reboot/fault.

The actual local checkout's Vite server was started on 127.0.0.1:5183 in demo mode, using the existing Railway backend through `/backend`. A browser reload reused the valid account session and selected Demo Panel / breaker 2 with current controller contact. With external AC OFF, the UI correctly showed OFF and unavailable/faulted live meter readings, rather than displaying stale values as live.

Evidence: `rehearsal-normal-v6-restore-01.log`, `rehearsal-normal-startup-01*`, `rehearsal-normal-startup-02*`.

## Wi-Fi loss/recovery — PASS within the tested scope

An OFF-only instrumented copy of the current dual source (`pzem-v1-dual-6-wifi-probe`) disabled arming and forced one real ESP32 station disconnect. No router configuration or credentials were changed. External supplies remained OFF. The link was observed unavailable for 35.141 seconds; 12 sampling attempts continued during that interval. Automatic association returned, followed by three successful telemetry uploads and three successful command polls. All 11 observed HTTP requests returned 200. Eighteen sampling intervals ranged from 3000 to 3006 ms. Both GPIOs stayed LOW/disarmed and no unexpected reset occurred.

The exact original normal v6 application was restored before the startup/operating rehearsal. This result covers current-source station loss/recovery while OFF. It does not qualify an AP outage on the unmodified image, RF interference, an energized-load Wi-Fi trip, or continuous metering during AC loss (the sampling attempts had unavailable PZEM measurements).

Evidence: `rehearsal-before-probe-disarm-01.log`, `dual-wifi-probe-preparation-01.json`, `rehearsal-probe-upload-01.log`, `rehearsal-dual-wifi-probe-01*`, and the normal restore log.

## Operating rehearsal and shutdown

The first powered preflight still found both meters unavailable despite the operator's supply-ON confirmation; that failed expectation is preserved. After the operator asked to restart, the second capture saw both meters recover to approximately 122 V and zero current/power, with both GPIOs LOW/disarmed. No ON was sent while the meters were unavailable.

The local dashboard server had stopped during the interruption and was restarted from the actual checkout. A new browser session required the operator to sign in again. It initially selected the separate unassigned `esp32-23`; the rehearsal explicitly selected **Demo Panel**, then verified the intended controller/channel mapping and fresh readings. The unassigned device was not reconfigured or operated.

One local ARMDEMO opened the five-minute session after fresh healthy/OFF checks. The following Railway commands were issued once each through the dashboard:

| Channel | Command | Command id | Result |
| --- | --- | --- | --- |
| 1 | ON | `69a00741-5f83-4c32-bba7-da51169d6625` | APPLIED; GPIO1 ON / GPIO2 OFF; unloaded reading remained zero |
| 1 | OFF | `61d9feb0-f914-45ec-bb4e-603209f578cb` | APPLIED; both outputs OFF |
| 2 | ON | `8e049abf-13b7-432b-b987-e2105e362955` | APPLIED; GPIO1 OFF / GPIO2 ON |

Channel 2 then logged automatic OFF at exactly `elapsed_ms=30000`; fresh dashboard state returned to OFF. No channel-2 manual OFF command was issued in this cycle. Channel 1 remained OFF while channel 2 was activated. **PZEM2 nevertheless recorded 0 A / 0 W throughout the ON interval.** The operator confirmed the bulb stayed dark with the 24 V switch ON. This is a failed physical load check despite the successful reported GPIO/control path. All 118/118 HTTP requests succeeded, with 59 sampling intervals of 3000–3216 ms and no observed crash/reset. OFF-only cleanup verified both GPIOs LOW/disarmed.

At the operator's explicit request, one repeat channel-2 ON (`35c608a8-98f2-47fa-8730-938e15716978`) was sent after another fresh healthy/OFF check and local ARM. It was APPLIED with GPIO1 OFF/GPIO2 ON, then automatically switched OFF at 30000 ms. The operator reported **no MOSFET indicator, no contactor click and no bulb**. PZEM2 remained at zero load. All 68/68 HTTP requests succeeded and no crash/reset was observed. One sample interval was 3307 ms, exceeding the existing 3300 ms cadence limit; the retry helper correctly reported that check FAILED (35 intervals, minimum 3000 ms). This failure is retained, not reclassified as a full pass.

The second OFF-only cleanup again verified both GPIOs LOW and the session disarmed. The operator was asked to switch both external supplies OFF and identify whether MOSFET2 PWM goes to GPIO23 on the same ESP32 as the three OLEDs or to another board. The operator confirmed the same ESP32. A source check found GPIO23 assigned only to channel 2 in the selected dual profile; the legacy profile's force-OFF loop is excluded by that build. OLED pins and the two UART pin pairs do not overlap GPIO23. The original normal-image hash remained unchanged. At this checkpoint the physical test was incomplete; the subsequent successful sequence is recorded below.

Evidence: `rehearsal-powered-preflight-01*` (failed meter-state expectation), `rehearsal-powered-preflight-02*` (meters recovered), `rehearsal-signed-in-preflight-01*`, `rehearsal-both-breakers-live-01*`, `rehearsal-both-breakers-disarm-01.log`, `rehearsal-breaker2-retry-01*`, and `rehearsal-breaker2-retry-disarm-01.log`.

## Follow-up after wiring checks — operating sequence PASS, cadence check FAIL

The operator followed the power-OFF reseating step. A 15-second OFF-only capture verified both GPIOs LOW/disarmed, both meters unavailable as expected with AC OFF, and 9/9 HTTP 200 responses. After power returned, PZEM1 was healthy while PZEM2 was unavailable. The local ARM guard refused the request before sending ARMDEMO; the dashboard also disabled ON and correctly showed unavailable meter readings. Subsequent polling still found PZEM2 unavailable despite the operator seeing both communication indicators flash. No interlock was bypassed and no ON was sent during those failed preflights.

After further wiring attention, PZEM2 recovered at approximately 120.5 V / zero load. A 20-second OFF-only recheck passed with both healthy, LOW/disarmed, and 13/13 HTTP 200 responses. One new bounded channel-2 ON (`f8c6a268-458a-4ec5-a4c7-5675fb1b2bfb`) was APPLIED then automatically switched OFF at 30000 ms, but still recorded zero load; 67/67 HTTP requests and all capture checks passed. OFF-only cleanup followed. These earlier zero-load observations are retained even though the final comparison succeeded.

The operator then explicitly requested breaker 1 followed by breaker 2. One fresh locally armed session ran the following sequence through the selected Demo Panel dashboard:

| Step | Command id | Recorded / observed result |
| --- | --- | --- |
| Breaker 1 ON | `15370450-b568-4d34-9c8e-432e88b36d93` | APPLIED; GPIO1 ON / GPIO2 OFF. Operator confirmed indicator and contactor click. Its unloaded meter stayed at zero. |
| Breaker 1 automatic OFF | Local cutoff | Logged `elapsed_ms=30000`; dashboard returned OFF before the channel-2 request. |
| Breaker 2 ON | `31ca4451-887b-4f40-8600-f8af8c400584` | APPLIED; GPIO1 OFF / GPIO2 ON. PZEM2 stabilized at 0.513–0.514 A, 62.9–63.1 W, PF 1.00; selected dashboard displayed approximately 0.51 A / 63 W. |
| Breaker 2 automatic OFF | Local cutoff | Logged `elapsed_ms=30000`; operator confirmed indicator, contactor click, bulb ON then automatic OFF. Dashboard and subsequent meter readings returned to OFF / 0 A / 0 W. |

No simultaneous activation was observed. A cached PZEM2 value of 63.2 W appeared in the first OFF-marked meter sample, then subsequent readings returned to zero; instantaneous meter refresh/physical cutoff timing was not independently measured. Energy remained 0.034 kWh at the meter's displayed resolution, so an energy-counter increment is not claimed for this cycle.

The 180-second sequence captured 115/115 HTTP 200 responses, healthy sensors/journals/cutoff timers and no observed reset/crash. Sixty sample intervals ranged 3000–3307 ms. One 3307 ms interval immediately followed a STATUS dump, so the unchanged 3300 ms cadence assertion FAILED. Both 30-second cutoff events nevertheless executed and the physical sequence completed. A passive idle capture was started to examine cadence without serial requests; its result is recorded separately below. The coincidence with STATUS is diagnostic evidence, not proof of a unique cause.

Final OFF-only cleanup verified the exact normal v6 profile, both GPIOs LOW and the session disarmed. The operator confirmed **both PZEM AC and 24 V OFF**, leaving USB/PowerBoost connected. This is safe idle rather than a full controller power-off. The operator described the successful change as tightening wiring "here and there". No individual loose connection, supply voltage or GPIO voltage was independently isolated; do not attribute the earlier failure to a specific wire or code defect.

Evidence: `rehearsal-reseat-supplies-off-01*`, `rehearsal-breaker2-reseat-live-01*` (ARM refused), `rehearsal-breaker2-reseat-powered-01*`, `rehearsal-pzem2-both-leds-01*`, `rehearsal-pzem2-recheck-02*`, `rehearsal-breaker2-reseat-live-02*`, `rehearsal-breaker2-reseat-disarm-02.log`, `rehearsal-sequential-breakers-live-02*`, and `rehearsal-sequential-breakers-disarm-02.log`.

## Passive cadence check — PASS within idle scope

A 65-second read-only serial capture sent no STATUS, READ, ARM or other command. It observed 22 sampling intervals of 3000–3002 ms and 41/41 HTTP 200 replies, with no reported output activation, command, arming event or reset/crash. The operator switched the external supplies OFF during this shutdown phase; the ESP32 remained powered. This supports a monitoring-overhead explanation for the earlier STATUS-associated 3307 ms interval, but does not prove causation or replace the failed energized-run cadence result. No threshold was relaxed and no firmware code was changed to obtain a pass.

Evidence: `rehearsal-passive-sampling-01.log` and `rehearsal-passive-sampling-01-summary.json`; reusable host helper `rehearsal_passive_serial.py`.

## Final shutdown observation — PASS

After the operator confirmed both external supplies OFF, a final 15-second STATUS/READ-only capture verified the exact original v6 profile, session disarmed, both GPIOs LOW, healthy journals/timers and both meters unavailable as expected with AC OFF. All 10/10 HTTP requests succeeded; no ARM, ON, upload, reset or crash occurred in that observation. The selected breaker-2 dashboard also showed OFF, disabled ON and unavailable live readings, correctly reflecting the power-OFF meter condition. The local dashboard server remains running for the next demonstration. The ESP32 remains powered by USB/PowerBoost; this is not full battery disconnection.

Evidence: `rehearsal-final-shutdown-01.log` and its summary. Original normal application SHA256 was checked again and remains `4B7A6A9D038B3398321021FB7410899B7C6B75A6BB397ABE6B7652690ACB09E1`.

## Operator-accepted Wi-Fi simulation follow-up

The operator confirmed the wiring secured and requested no further investigation of the documented timing miss. Router controls were unavailable; the operator explicitly asked to mimic a disconnect. A second OFF-only current-source diagnostic test passed with 35.031 seconds of station loss, 12 sampling attempts and automatic reconnection followed by three accepted uploads and three accepted polls. Both outputs stayed LOW/disarmed throughout. The exact original normal v6 image was then restored and hash-verified by esptool. A 30-second normal-profile observation passed all readiness/state checks with 19/19 HTTP 200, no arming or ON command and both GPIOs LOW/disarmed. External supplies remain last confirmed OFF, USB/PowerBoost connected.

This completes the requested simulated test. A true AP outage on the unmodified image, RF interference and an energized-load trip remain outside its scope. The diagnostic is not left installed. The earlier timing miss and failed fixture attempts remain preserved. See `wifi-simulation-02-result.md` and its raw captures.

## Scope and retained limitations

No Git commit/push, hosted code deployment, model retraining, device remapping, energy reset or credential change is part of this rehearsal. The current Railway ML model remains unchanged by the operator's choice. Its previous purifier-to-charger and second-bulb-to-fan misclassifications remain failures; a displayed 100% vote-share is not overall accuracy. The 30-minute soak remains deferred. Calibrated meter accuracy, independent contact feedback, battery endurance and exact physical cutoff timing remain unqualified.

The reusable operator procedure is `DEMO_STARTUP_CHECKLIST.md`.
