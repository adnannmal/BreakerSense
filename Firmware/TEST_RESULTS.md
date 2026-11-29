# Local firmware verification — November 22, 2026

Implemented in the local VS Code Firmware project. Initial checks were local;
live Railway checks were added after explicit user authorization. No commit,
push, or backend deployment was performed.

| Check | Result |
| --- | --- |
| Native C++11 controller policy | PASS: 8,233 assertions |
| Shared firmware V1 encoder/response parser | PASS: 21 assertions |
| Exact firmware packets against temporary local PostgreSQL/Express backend | PASS |
| Existing backend command, multichannel, reading validation suites | PASS: 39 tests |
| Standard esp32dev build | PASS |
| Local-only esp32dev_bench build | PASS |
| Serial device discovery | COM3, Silicon Labs CP210x USB UART bridge |
| Passive serial observation of pre-existing firmware | PZEM invalid/unavailable; V1 status-only telemetry |
| Local-only bench image uploaded to COM3 | PASS: written image hashes verified |
| USB bench run with only ESP32 connected | PASS: 10 checks over 45 seconds |
| On-device controller policy self-tests | PASS: 8,233 assertions |
| Sampling during 4-second in-memory HTTP requests | PASS: 14 intervals, 3000–3001 ms; mean 3000.2 ms |
| Missing-sensor payload and serial ON gating | PASS: status-only/no measurements; ON rejected |
| Real NVS sequence reservation across reboot | PASS: previous maximum 215058, next first observed 216066 |
| Reboot startup | PASS: storage OK, ON disabled, self-tests pass, no reset loop |
| Live Railway run, 120 seconds | PASS: 66/66 HTTPS requests returned HTTP 200 |
| Live telemetry | PASS: 35 status-only uploads; 208–482 ms, mean 329.9 ms |
| Live command polling | PASS: 31 successful polls; initial TLS connection took 12145 ms |
| Sampling with real HTTPS | PASS: 39 intervals, 3000–3001 ms; mean 3000.4 ms |
| Live watchdog/stability checks | PASS: no reset loop/panic in the final 120-second run |
| Live authentication checks | PASS: valid credentials 200; missing/invalid/mismatched credentials 401 |
| Live command creation/acknowledgment | Skipped at user's request; local contract/policy tests passed |
| Physical PZEM/contactor/Wi-Fi/power-failure acceptance | Pending connected equipment/local test network |

Compiler/toolchain: Zig 0.17.1 for host C++11 tests, PlatformIO 6.2.0,
espressif32 6.12.0, Arduino ESP32 2.0.17, Xtensa GCC 8.4.0.

Controller tests cover startup OFF, disabled ON, valid/invalid sensor data,
Wi-Fi/time/meter/backend/storage faults, fault latching and local recovery,
repeat commands without actuation, persistence across reboot, command deadlines,
journal exhaustion, write failures before and after GPIO changes, failed GPIO
readback, sequence reservation across reboot, millis rollover, and a simulated
75-second network stall. The GPIO/storage devices in those tests are simulated.

Protocol tests use the exact shared encoder included by the firmware. Its packets
were then accepted by the real local backend harness, including all six metrics,
status-only failure reports, sequence duplicate handling, rejected ON, applied OFF,
and UNKNOWN physical feedback. This does not test real ESP32 TLS or Wi-Fi behavior.

The existing backend suites also passed after rerunning with localhost socket
access outside the sandbox; the initial sandbox attempt was blocked by EACCES,
not a backend assertion failure.

The first embedded bench run exposed a test-harness stack overflow. Xtensa GCC
allocated a 33 KiB frame for the desktop-style suite, exceeding its initial 16 KiB
bench stack. The bench-only stack was increased to 64 KiB; the repeated USB test
and reboot checks then passed. Normal firmware stack allocation is unchanged.

Live testing initially exposed IDLE0 watchdog starvation during TLS work. The
HTTPS worker now runs at idle priority on core 0, sharing CPU time with its idle
task while leaving the control task on core 1. Watchdog protection remains enabled.
The original four-second TLS budget also timed out; the measured initial live
connection took 12.145 seconds, so the handshake budget is now 15 seconds.
CA validation and the independent control-task safety lease remain enabled.

The ESP32 is now left running the normal `esp32dev` profile, connected to Railway,
with GPIO ON disabled. Only the bare ESP32 was connected, so real status-only
reports were sent; no appliance measurements were fabricated. USB logs are in
`test/usb-bench.log`, `test/usb-reboot.log`, and `test/railway-live.log`.
The live summary is in `test/railway-live-summary.json`. Short runs do not establish
long-term heap stability, Wi-Fi recovery, or physical electrical dependability.



Replaced source/config files were backed up to:
`C:\Users\thisi\Documents\ChatGPT\BreakerSense\.backups\firmware-before-reliability`.
The backup manifest records before/after SHA-256 hashes at installation; a final
file manifest records the delivered files. Credentials and the CA certificate
were not changed. A read-only flash backup saved the configuration area and
partial application chunks under the private, Git-ignored workspace directory
`private-backups`; larger reads stalled, so there is no complete original flash
image. The original source/config backup is available for rebuilding a rollback.
See RELIABILITY.md for operating behavior and remaining physical acceptance
checks. Bare-board bench results do not establish full electrical dependability.

LCD code, dependencies and profiles have been removed at the user's request. Only esp32dev and esp32dev_bench remain. PZEM measurements are deferred; this removal does not change the controller policy or device API.

LCD-removal verification: esp32dev and esp32dev_bench both compile successfully. No firmware upload or PZEM hardware measurements were performed for this change.

## Backend update verification — November 29, 2026

The local main checkout was fast-forwarded to Darren's merged backend update,
`12d55ca` (PR #13). Existing local changes were preserved, with backups under
the workspace `.backups/2026-11-29-before-backend-sync`. No new commit or push
was made. Both builds now identify as `pzem-v1-reliable-3`.

Changes for this backend: valid samples include computed apparent power in VA;
telemetry replies must match sequence, channel and expected stored/status-only
result; accepted telemetry/poll counters and sequence are visible through STATUS.
The controller does not depend on ML execution and uses the unchanged V1 API.

| Check | Result |
| --- | --- |
| Updated local backend suite | PASS: 86 tests |
| Native controller policy | PASS: 8,233 assertions |
| Shared firmware protocol | PASS: 27 assertions |
| Exact firmware packets against local V1 backend | PASS: storage, duplicate, fault heartbeat, ON rejection and OFF acknowledgment |
| Exact packets against live ML/power-alert backend logic | PASS: synthetic prediction and High alert; sensor fault preserves readings without creating predictions |
| Normal and bench PlatformIO builds | PASS |
| USB bench, 45 seconds | PASS: 10 checks; 14 sample intervals, 3000–3001 ms |
| Normal firmware flashed to COM3 | PASS: flash hash verified; ON disabled |
| Live Railway, 150 seconds | PASS: 67/67 HTTPS requests returned HTTP 200 |
| Telemetry replies | PASS: 36 STATUS_ONLY responses; 171–667 ms, mean 354.9 ms |
| Command polls | PASS: 31 replies; 316–13737 ms including initial TLS |
| Sampling during live HTTPS | PASS: 49 intervals, 3000–3001 ms; mean 3000.3 ms |
| Reset/watchdog checks during live run | PASS: one startup, no panic or reset loop |

The initial clock synchronization delayed HTTPS startup; sampling continued
throughout. The normal firmware was left running with GPIO commanded OFF and
ON disabled. Only USB was connected. Status-only heartbeats represent the absent
PZEM honestly; no live electrical readings or appliance accuracy were tested.
Live command creation/acknowledgment remains skipped at the user's request.
Synthetic integration tests verify API behavior, not ML accuracy. Physical
PZEM/contactor tests and an extended reliability soak remain outstanding.

Evidence: `test/backend-update-bench.log`, `test/backend-update-live.log`,
`test/backend-update-live-summary.json`, and `test/backend-update-build.log`.
The repeatable `test/run_local_tests.ps1` now includes both backend contract tests.

### Backend review findings

Two backend-only behaviors were reproduced against the unmodified `12d55ca`
snapshot using a temporary local database. They were left unchanged in this
firmware update:

- After a load changes from 60 W to 1450 W, `current-guess` can still return
  PREDICTED/lamp with the older 60 W guess until it is replaced or ages out.
- An existing Medium power alert opened at 1201 W against a 1200 W limit updates
  its observed value to 2000 W but retains Medium severity and the 1201 W message.

Reproduction and output are stored in the workspace under
`reviews/2026-11-29-12d55ca/edge_checks.cjs` and `edge-checks.log`.
These backend predictions/alerts do not participate in the firmware safety policy.

## Three SSD1306 OLEDs — November 29, 2026

V4 (`pzem-v1-reliable-4`) adds optional 128x64 SSD1306 pages for measurements,
controller health and backend/Wi-Fi status. Each display has a separate pin pair,
so identical I2C addresses do not require a multiplexer. See OLED_WIRING.md.

- Both final PlatformIO profiles build successfully with pinned SSD1306 2.5.18,
  Adafruit GFX 2.0.0 and BusIO 1.17.4 dependencies.
- Native controller (8,233 assertions), protocol (27 assertions), both local
  backend contracts and new OLED page tests pass. OLED tests cover missing/stale
  samples, genuine zero load, commanded/physical-state labels, upload age,
  stale snapshots and millis rollover.
- The final V4 bench image was flashed and passed all 10 USB checks over
  45 seconds. All three OLED pin pairs reported absent. Fourteen sampling
  intervals were 3000–3001 ms (mean 3000.6 ms); ON was rejected and there was
  no watchdog panic or reset loop.
- Normal V4 was restored and passed all nine checks in a 150-second live
  Railway run: 80/80 HTTPS replies were HTTP 200 (42 telemetry, 38 polls).
  Forty-nine sampling intervals were 3000–3001 ms (mean 3000.4 ms), with no
  reset/panic. During the run an SSD1306 response appeared at 0x3C on GPIO21/22;
  GPIO18/19 and GPIO32/33 remained absent. The user confirmed all three modules
  currently share GPIO21/22, so this response cannot identify each module
  individually and all receive the same measurements page. Different pages
  require separate pin pairs or a multiplexer; addresses cannot be assigned in
  software. This shared-wiring state was superseded by the three-screen check
  below after the user rewired the screens.

The initial software and bare-board checks do not verify visible OLED rendering,
electrical operation of the three isolated buses, disconnected/reconnected
screen recovery or a stuck SDA/SCL line. These require the screens connected.
No PZEM measurements or contactor tests were performed, and ON remains disabled.
No commit or push was made. Prior firmware is backed up in the workspace at
`.backups/2026-11-29-before-oled`.

### Three connected OLEDs: verified November 29, 2026

After rewiring, a fresh 100-second run detected all three at 0x3C:
screen 1 on SDA21/SCL22, screen 2 on SDA18/SCL19, and screen 3 on SDA32/SCL33.
The user confirmed the measurements, controller and connection pages all looked
correct. All nine serial/live checks passed: 53/53 Railway requests returned
HTTP 200 (28 status-only uploads, 25 command polls); 33 sampling intervals were
3000–3001 ms (mean 3000.7 ms). No reset loop/watchdog panic occurred, and GPIO
remained commanded OFF with ON disabled. Minimum observed heap was 158920 bytes.
No PZEM was connected, so this verifies unavailable-data display rather than
physical measurements. Normal V4 remains flashed. Long-term operation, stuck-bus
faults and individual-screen reconnect behavior remain unverified.

Evidence: `test/oled-three-displays.log` and
`test/oled-three-displays-summary.json`.

### PR #12 integration, November 29, 2026

The isolated PR resolution combines James's unchanged UI source with Darren's
`12d55ca` backend plus additive migration 7 for the circuit label. Both firmware
profiles compile with placeholder credentials. The native suite passes 8,233
controller assertions, 27 protocol assertions and the OLED page checks. Both
exact-packet contracts pass against this resolved backend, including synthetic
live ML/power-alert processing and sensor-fault status-only reports. The resolved
backend passes 91 tests; frontend lint and production build pass. This local PR
validation did not upload firmware, change Railway, rotate real keys, or send
commands to the connected ESP32. Its previously verified V4 firmware is unchanged.
