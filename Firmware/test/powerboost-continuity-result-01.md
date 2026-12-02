# PowerBoost battery continuity test — 2026-12-02

**PASS for the tested computer-USB removal and reconnection cycle: no reporting interruption or controller restart was observed.** This is a functional test with limited time resolution, not proof of an electrically zero-millisecond handoff.

## Fixture and method

The operator reported a PowerBoost 1000C, a 3.7 V battery described as 3600 mA (presumed capacity 3600 mAh, not independently verified), PowerBoost 5V to the ESP32 board's 5V pin, and common GND. The PowerBoost's own USB charging input was already unplugged. PZEM AC and the 24 V coil supply stayed OFF. The battery and PowerBoost output wires stayed connected throughout. The computer and router stayed powered independently.

Before removal, OFF-only DISARM and fresh serial status verified pzem-v1-dual-demo-6, both GPIO25/GPIO23 LOW, disarmed, and journals/timers ready. No flash/reset, ARM or ON was performed. A separate local read-only page used the existing authenticated frontend API to poll the owner-scoped Railway controller endpoint about every two seconds, with a five-second request timeout. It recorded controller contacts and each breaker's telemetry contact timestamps separately, without saving credentials or sending control/model commands.

The operator unplugged the ESP32 computer USB cable and confirmed all three OLEDs stayed on. COM3 disappeared. The operator separately confirmed the PowerBoost charger input was already unplugged, establishing battery-only operation. After the hold, the operator reconnected only computer USB, confirmed all three OLEDs stayed on and RESET was untouched; COM3 returned.

## Measured results

Overall cloud capture: **02:34:22.550–02:43:02.196 EST, 519.646 seconds (8 minutes 40 seconds)**.

| Metric | Result |
| --- | --- |
| Successful cloud observer requests | 247 / 247 |
| Observer request failures | 0 |
| Controller offline observations | 0 |
| Distinct observed controller contacts | 222 |
| Longest observed controller-contact gap | 3.592 s |
| Baseline longest controller-contact gap | 3.483 s |
| Maximum server-reported contact age | 3 s, rounded by the server |
| Longest observer polling gap | 3.010 s |
| Channel 1 longest observed telemetry-contact gap | 3.586 s |
| Channel 2 longest observed telemetry-contact gap | 3.561 s |
| Reported outputs | Both OFF in all 247 observations |

Both channels had 173 distinct observed telemetry contacts. Sensor status remained error/unavailable as expected while PZEM AC was OFF; these were continuing status heartbeats, not valid electrical measurements.

| Conservative marker-defined phase | Duration | Cloud checks | Longest controller gap | Channel 1 / 2 telemetry gaps |
| --- | ---: | ---: | ---: | ---: |
| Computer USB connected baseline | 50.074 s | 25 / 25 | 3.483 s | 3.380 / 3.381 s |
| Removal requested through battery-only confirmation | 230.223 s | 103 / 103 | 3.487 s | 3.586 / 3.561 s |
| Explicitly confirmed battery-only hold | 96.051 s | 48 / 48 | 3.592 s | 3.270 / 3.276 s |
| Computer USB reconnection requested through confirmation | 46.573 s | 23 / 23 | 3.469 s | 3.212 / 3.212 s |
| Confirmed computer USB restored | 96.725 s | 48 / 48 | 3.397 s | 3.404 / 3.405 s |

The physical unplug/replug happened between request and confirmation markers, rather than at their exact timestamps. The operator confirmed battery-only operation had already been in effect before the explicit battery-only marker. The whole 8:40 capture must not be described as 8:40 entirely on battery.

## Restart and final-state check

The non-persisted firmware sampling counter continued from 185–187 before the test to 408–412 afterward, consistent with the elapsed time at approximately three seconds per sample. It is initialized to zero on boot; the final value also exceeds the number of samples that could accumulate following a reset anywhere within the approximately 11-minute serial observation interval. This supports no ESP32 reboot during the tested removal/restoration. No reboot/brownout/crash marker was observed in the before/after serial captures; the battery interval itself had no serial connection.

The final 15-second STATUS/READ-only check passed: exact profile, both GPIOs LOW/DISARMED, journals/timers ready, expected unavailable meters, no observed reset, and 9/9 HTTP 200 replies. Firmware API counters reported zero errors. Current state: computer USB reconnected; PowerBoost battery/output wiring still connected; PowerBoost charger input unplugged; PZEM AC and 24 V OFF.

## Limits and local additions

No reporting downtime was detected at the approximately two-second observer / three-second telemetry resolution. These observed server intervals are not millisecond voltage measurements, calibrated power-outage durations, or proof of Wi-Fi association continuity at every instant. Battery capacity/runtime, low-battery cutoff, temperature, rail ripple, simultaneous source/backfeed protection, loaded PZEM operation, and the PowerBoost's own charger-input-to-battery switchover were not qualified. This cycle specifically removed/restored computer USB while the PowerBoost charger input was absent.

Added a separate local read-only power-test page, gap-summary helper and tests, and an offline per-channel/phase analyzer. All five targeted analyzer tests passed and the new frontend files passed lint. The existing dashboard design and firmware were not changed for this test. No Git commit/push, hosted deployment, ML-model change, recording discard or key rotation occurred.

Evidence: `powerboost-continuity-01.json`, `powerboost-continuity-analysis-01.json`, `powerboost-before-usb-removal-disarm-01.log`, `powerboost-after-usb-restoration-status-01.log` and its `-summary.json`. The original browser download is retained in Downloads. The reusable development page is `http://127.0.0.1:5183/power-test.html` when the local frontend server is running.
