# Requested simulated Wi-Fi outage — 2026-12-02

The operator confirmed the wiring was secured and asked to finish Wi-Fi testing without further work on the documented timing miss. The operator could not access router controls, then explicitly requested a mimicked disconnect. This is therefore a simulated station outage, not an AP outage of the unchanged production image.

## Test result — PASS

The current normal controller was verified `pzem-v1-dual-demo-6`, OFF/disarmed with both meters unavailable as expected after external supplies were switched OFF. Its read-only preflight observed 10/10 HTTP 200 replies. The exact original normal firmware image was retained and its SHA256 checked before the test. The private diagnostic's unchanged controller/network/display/protocol files were checked against the local checkout; ARM permission was explicitly disabled and no hardware authorization path remained in its ARM command.

A temporary diagnostic application `pzem-v1-dual-6-wifi-probe` was uploaded at 0x10000 with esptool hash verification. NVS and partition data were not erased. Its ARM guard was actively checked and refused arming. One NETTEST command then disconnected the real ESP32 station and held reconnection for 35000 ms.

| Observation | Result |
| --- | --- |
| Observed station-unavailable interval | 35.031 seconds |
| Sampling attempts during outage | 12; PZEM AC was OFF, so measurements were unavailable |
| Automatic association recovery | Confirmed without operator reconnect/reset |
| Successful recovered telemetry uploads | 3 |
| Successful recovered command polls | 3 |
| Observed HTTP requests | 11/11 HTTP 200 |
| Output state | GPIO25 and GPIO23 LOW, session disarmed throughout |
| Unexpected reset/crash | None observed during the test |

All existing probe assertions passed. No ON command was sent and neither contactor/load was energized by this test. Router credentials/settings were not changed. No new investigation, threshold change or fix of the earlier timing miss was performed; the original failed results remain preserved.

## Restoration

The exact original application `pzem-v1-dual-demo-6` was restored at 0x10000 and esptool verified the written data. Original-image SHA256: `4B7A6A9D038B3398321021FB7410899B7C6B75A6BB397ABE6B7652690ACB09E1`. A 30-second normal post-restore observation passed every readiness/state check: both GPIOs LOW, session disarmed, both meters unavailable as expected with external AC OFF, journals/timers healthy, no unexpected reset/crash, and 19/19 HTTP 200 responses. No ARM or ON was sent after restoration. Evidence is recorded in `wifi-simulation-normal-restored-02*`.

The result qualifies OFF-only current-source station disconnect/reconnection and resumed Railway communication. It does not qualify an AP outage on the unchanged image, RF interference, or an energized-load fail-OFF event. The diagnostic is temporary and is not left installed.

## Evidence

`wifi-installed-preflight-01*`, `wifi-simulation-before-disarm-02.log`, `wifi-simulation-probe-upload-02.log`, `wifi-simulation-probe-02*`, `wifi-simulation-normal-restore-02.log`, and `wifi-simulation-normal-restored-02*`.

No Git commit/push, hosted code deployment, model training, device remapping, energy reset or credential change occurred. Both external supplies were last confirmed OFF; USB/PowerBoost remains connected.
