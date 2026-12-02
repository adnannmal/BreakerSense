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
### Local checkout synchronization, November 29, 2026

Local main was fast-forwarded to `67579b1`, with the earlier local telemetry
breaker-name response/test and README changes preserved. Runtime firmware files
and build configuration match the already tested V4, so no firmware upload or
connected-board reset was needed. Private ESP32 configuration was preserved.
Both firmware profiles compile; the native suite passes 8,233 controller and
27 protocol assertions plus OLED page checks. Both exact-packet backend contract
tests pass against the pulled local backend. Its complete suite passes 92 tests,
including the preserved local breaker-name test. Frontend lint/build pass.

An ignored development environment and optional Vite proxy connect the local UI
at http://127.0.0.1:5173/ to the existing Railway backend. HTTP smoke checks pass
for the home/account routes and proxied health endpoint; the unauthenticated
device API correctly returns 401. No account/device mutations were made by these
smoke checks. UI source/design is unchanged. No changes were pushed.

### Additional low-voltage modules, November 29, 2026 — NOT a stability pass

A 90-second STATUS/READ-only observation (no intentional reset, upload or output
command) captured 50/50 successful HTTPS requests, GPIO commanded OFF, and all
three OLEDs detected at 0x3C on their assigned pin pairs. PZEM remained unavailable,
consistent with the stated AC-disconnected setup; this does not validate meter
wiring or measurements. The serial log explicitly recorded "Brownout detector
was triggered" followed by a V4 startup. Sampling was 3000–3001 ms between resets,
but continuity was interrupted. The power-related restart must be isolated before
switching/energized tests. Physical contactor position remains UNKNOWN. Module
inventory and whether the user disturbed power/wiring during capture are pending.
No firmware changes were made. Logs: test/hardware-usb-observe.log and
hardware-usb-observe-summary.json. This result supersedes any assumption that the
newly connected assembly has passed stability testing.

### Hands-off repeat after manual-reset clarification, November 29, 2026

The user clarified that they pressed the board reset button during the previous
capture. That run is interrupted and cannot establish spontaneous instability;
its recorded brownout message remains an observation, with its exact cause not
isolated. A fresh 90-second STATUS/READ-only run, with no requested reset/upload/
actuation, passes all five observation checks: 57/57 HTTPS responses HTTP 200,
30 sampling intervals at 3000–3001 ms (mean 3000.7 ms), GPIO commanded OFF, and no
observed brownout/startup/panic/watchdog message. Observed heap 168116–170452 bytes.
PZEM remained unavailable; no AC-powered measurements or coil actuation were
verified. This is a short observation, not long-term power-supply qualification.
Logs: test/hardware-hands-off.log and hardware-hands-off-summary.json.

### AC-powered PZEM observation, November 29, 2026

A 90-second STATUS/READ-only run passed all five controller observation checks:
56/56 HTTPS replies HTTP 200; 30 sample intervals 3000–3002 ms (mean 3000.7 ms);
all observed status lines sensor OK and GPIO commanded OFF; no observed reset,
brownout or panic. Readings were approximately 118 V, 60 Hz, 0 A and 0 W, with
stored energy 0.011 kWh and PF 0.000 at zero reported load. Telemetry replies
confirmed STORED. These establish plausible meter communication and backend
acceptance, not calibration, loaded CT accuracy or electrical interface safety.
The user reports direct RX2/TX2 wiring without a level shifter; voltage
compatibility remains unverified. No energy counter reset was requested.

MOSFET actuation was not attempted: user reports a 24 V supply on DC+/DC-,
GPIO25/PWM, ESP32 GND/signal GND, and OUT- to contactor A2. The earlier contactor
identification specified a 12 V AC/DC coil. Actual coil-label voltage, OUT+
connection, supply terminal interpretation and suppression are still unresolved.
Firmware ON remains disabled. Logs: test/pzem-ac-observe.log and
pzem-ac-observe-summary.json.

### Contactor label and test fixture clarification, November 29, 2026

The user confirmed the actual coil label is 24 V AC/DC (correcting the earlier
12 V description). They confirmed OUT+ to A1, OUT- to A2, one 24 V DC supply
feeding DC+/DC- (negative return, not a separate -24 V rail), and contactor main
contacts unwired. No documented coil transient suppression was confirmed.
The energized coil/MOSFET switching test has NOT been performed. The separate
workspace .tools/mosfet-bench image compiles and provides a serial-armed 500 ms
pulse with independent timer cutoff, startup LOW, and no networking. It has NOT
been uploaded. The connected board remains on normal V4 with ON disabled.
A verified suppressor or a rated non-inductive test load is needed before the
energized switching test. PZEM communication results above remain valid; these
are not a pass for MOSFET/contactor operation.

### Energized MOSFET indicator test and V4 restore, November 29, 2026

The seller's diagram identifies an onboard output indicator. The user disconnected
both contactor coil wires from OUT+/OUT- and confirmed those terminals empty,
then powered the NOYITO module from one 24 V DC supply with its output indicator
off. The standalone bench image was uploaded while the user reported USB-only
power. A STATUS check verified GPIO25 LOW, unarmed, ready, before external power
was requested. No coil was connected for any commanded pulse.

Exactly one serial-armed 500 ms pulse was requested. GPIO readback changed
LOW -> HIGH -> LOW; automatic cutoff and the explicit OFF command left it LOW.
The user confirmed a brief output-indicator flash followed by OFF. This passes
an energized indicator-level switching check only. It does not verify output
voltage/current, actual pulse waveform, thermal/current capacity, isolation,
coil release time, contact continuity or inductive turn-off behavior. No energized
contactor-coil test was performed; suppression remains unverified.

The exact pre-test normal V4 binary was restored (SHA-256 match), with ON disabled
and storage OK. In the 100-second follow-up, all five observation checks pass:
56/56 HTTPS replies HTTP 200; 33 sample intervals 3000–3044 ms (mean 3002.5 ms);
GPIO commanded OFF; one expected initial boot at 0.33 seconds and no unexpected
reset, brownout or panic. All three OLEDs were detected and the user confirmed all
pages working. A mistaken missing-display report was withdrawn; no OLED firmware
changes were made. PZEM readings after restoration were valid at about 119 V,
so its AC side must be treated as energized despite the earlier power-off setup
instruction; the user was informed to leave wiring untouched. Bench mode has
ended, Railway communication and normal OLED pages are restored, and the coil
remains disconnected. No extra pulse, energy reset, commit or push was requested.

Evidence: test/mosfet-bench-pulse.log and its summary, test/mosfet-restored-normal.log
and its summary, plus upload/off-check logs. The local-only bench source is in
C:\Users\thisi\Documents\ChatGPT\BreakerSense\.tools\mosfet-bench.

### PZEM AC loss and recovery, November 29, 2026

A continuous 204.5-second STATUS/READ-only capture passed all six staged checks.
Live readings and STORED replies established a baseline. The user switched off
only the PZEM AC supply while leaving the ESP32 on USB. Sensor loss was observed
at capture +38.97 s; 53 invalid-reading/status-only cycles followed, with 53
accepted STATUS_ONLY replies. First recovered readings were observed at +198.02 s,
about 159 seconds after the first invalid sample. Three recovered reading prints
and three new STORED replies confirmed recovery at +204.52 s. All 126 observed
HTTPS responses were HTTP 200. Every observed GPIO status remained OFF, sensor
status changed OK -> ERROR -> OK, and no reset, brownout or sensor relapse was
observed. Observation times are not physical switch-time measurements.

No firmware upload, reset or output actuation was requested during this test.
This verifies OFF-state sensor-loss behavior and automatic measurement/upload
recovery; it does not verify shutdown of an energized contactor or live database
history through an independent query. The test logger sends STATUS/READ only.
The user's PlatformIO monitor had to be closed to release COM3 before capture.
Evidence: test/pzem-power-recovery.log and its state/summary files.

### ESP32-only WiFi disconnect/recovery, November 29, 2026

Because the computer and ESP32 share WiFi, an ignored copy of V4 was built for
one controlled station-disconnect test. It adds a NETTEST command that disables
ESP32 auto-reconnect, disconnects without erasing credentials, holds reconnection
for 35 seconds, and then requests reconnect automatically. The image has a
compile-time assertion that ON is disabled. Router and computer network settings
were not modified. Original normal firmware source was not changed.

All seven staged checks passed: the serial-observed disconnected interval was
35.203 seconds; 12 meter printouts occurred during link loss; 23 sample intervals
were 3000–3001 ms; GPIO stayed commanded OFF; no brownout, panic or unexpected
startup occurred. Automatic station reconnection was observed, followed by four
confirmed STORED replies and three successful polls. All 11 completed HTTP
requests returned 200. A low-level stale TLS diagnostic (-76) appeared while
recovering the old connection; transport recovered automatically without any
API-level errors. Sampling continued, but telemetry was not lossless: the
one-slot queue overwrote older unsent snapshots as designed. A computer-side
health request also returned 200 around the recovery point.

The exact pre-test normal V4 binary was restored (SHA-256 match). Its 90-second
follow-up passed all five observation checks: 40/40 HTTPS requests HTTP 200,
29 sampling intervals at 3000–3016 ms (mean 3001.1 ms), healthy meter readings,
GPIO OFF, storage OK, all three OLEDs detected, one expected initial startup at
0.33 seconds, and no unexpected reset/brownout/panic. ON is disabled and no
NETTEST command remains in the restored normal image. No keys were rotated,
no firmware source was committed/pushed, and no output command was sent.

Scope: this is a controlled ESP32 station disconnect, not a router power outage,
physical RF impairment, prolonged soak or shutdown of an energized contactor.
The coil remains disconnected and its switching/suppression validation is pending.
Evidence: test/wifi-recovery.log and summary, test/wifi-restored-normal.log and
summary, and build/upload logs. Temporary source is in the Git-ignored workspace
.tools/wifi-recovery; normal source and private configuration remain preserved.

### Connected fixture and live dashboard check, November 29, 2026

Current fixture supersedes earlier disconnected-coil descriptions: the user now
reports the coil connected to MOSFET OUT+/OUT-, the module supplied by 24 V DC
from an AC-powered supply, and an enclosed 60 W bulb fixture with CT around one
load conductor and mains terminals covered. The bulb requires contactor closure;
it cannot be switched independently as initially understood. ESP32 remains USB
powered. No reference wattmeter or battery path has been confirmed.

A new 90-second STATUS/READ-only run passed all five observation checks: 57/57
HTTPS requests returned 200, 30 sample intervals were 3000-3098 ms (mean 3004.0
ms), all observed GPIO status lines reported OFF with sensor OK, and no startup,
brownout, panic or watchdog event was observed. Heap readings were 167572-170040
bytes. These are software-reported GPIO and meter values, not contact feedback.

The existing logged-in Railway dashboard was inspected read-only. Its last-contact
and sensor timestamps advanced; it showed Connected, reported OFF, approximately
118.2-118.5 V, 0.0 A, 0.0 W, three reporting metrics, no temperature measurement,
and no active alerts. No output button was used, token extracted or account/key
changed. This confirms visible zero-load telemetry; loaded history and stale UI
transitions were not verified in this observation.

An ignored STATUS-only logger for bulb OFF/ON/OFF recorded the OFF baseline and
66/66 successful HTTP replies over its saved 105-second observation. It was stopped
when the user clarified that bulb ON requires the contactor. No loaded samples
were obtained. Its result is PAUSED_FIXTURE, not PASS or a meter failure. No output
command, firmware upload or intentional reset was sent in these checks.

The latest user-provided contactor description says 12 V AC/DC, conflicting with
the earlier reported 24 V coil label and the currently reported 24 V DC supply.
Actual coil-label voltage must be verified before energization. Coil transient
suppression remains unverified. The Baomain product page offers both 12 V and
24 V variants but does not establish which unit is connected or document its
suppression. The public NOYITO manual link could not be retrieved. Sources:
https://baomain.com/products/2no-ac-dc-household-contactors-25a-2p-bmc7-25u
https://www.ti.com/document-viewer/lit/html/snvaa45

Remaining acceptance: resolve coil voltage and suppression; loaded bulb/CT
response; energized shutdown/latch and physical contact release; live command
creation/ACK; actual-board backend timeout/recovery and reset/power-cycle behavior
on an isolated fixture; independent meter comparison; battery/power-path tests if
hardware is installed. Earlier native fault/protocol tests, OFF-state meter-loss
recovery and controlled WiFi-disconnect tests remain valid within their recorded
scope. Physical boot-pin transients and electrical protection remain unverified.
The 30-minute soak is explicitly deferred by the user.

Evidence: test/loaded-fixture-baseline.log and summary, test/pzem-bulb-response.log
and its state/summary, and test/dashboard-live-observation.json. Prepared local
logger: C:\Users\thisi\Documents\ChatGPT\BreakerSense\.tools\loaded_meter_check.py.
No firmware implementation changes, commit, push or deployment were made here.


### Coil voltage correction, November 29, 2026

The user corrected the contactor description to BAOMAIN 25A 2NO 24V AC/DC,
consistent with the earlier reported 24 V coil label. The reported 24 V DC supply
matches that nominal coil rating; the intervening 12 V description is superseded.
The voltage-description mismatch is resolved based on the user's confirmation.
Coil transient suppression remains unverified. No energized coil test, output
command, firmware upload, reset, commit or push was performed for this correction.
Loaded measurement and energized shutdown acceptance remain pending.

### Bounded loaded bulb test, November 29, 2026

The user answered "verified" to the coil-protection question. This is recorded
as user confirmation; suppression type/part number and independent inspection
were not supplied. The user then confirmed external power OFF before upload,
and PZEM AC/24 V supply back ON after the idle-LOW inspection.

An ignored V4 fixture-test copy builds successfully and passes 55 host assertions
of the actual diagnostic hooks with the real controller and simulated hardware.
Normal source is unchanged. Its GPIO guard blocks ordinary serial ON and remote
ON, requires a three-second arm window and unchanged health gates, schedules a
30-second timer before output permission, adds a loop cutoff, limits use to five
tests per boot, and enforces a ten-second cooldown. The exact normal V4 binary
is backed up for restoration. Fault modes are explicitly injected and must not
be described as actual Railway/UART/RF outages.

Upload hashes verified. Idle inspection found GPIO LOW, unarmed, tests=0, storage
OK, all three OLEDs detected, and one expected initial startup. First armed load
cycle passed all ten automated checks: nine positive loaded samples at 59.1-59.3 W
and 0.502-0.504 A; GPIO HIGH then LOW; automatic loop cutoff recorded at 30000 ms;
healthy OFF recovery and real STORED replies; 17 intervals at 3000-3211 ms; no
observed unexpected reset. The independent timer cutoff did not provide the end
marker on this run; it must not be claimed as independently waveform-verified.
Physical contact feedback remains UNKNOWN; no reference meter was used. The
user's visual bulb ON/OFF confirmation is still pending before further cycles.

Visible Railway UI observations: while meter AC was off, it showed Connected but
Sensor readings are stale, zero reporting metrics, Stale metric labels, and a
recent-reading requirement on Turn on. During the load it showed reported ON,
117.6 V, 0.5 A and 59.2 W; following cutoff it showed OFF, 117.8 V, 0.0 A and 0.0 W.
No command button was used in this first cycle. This verifies visible measurement
and stale-state transitions; it is not an independent database-history query.

The temporary test image remains installed, idle LOW and unarmed, with one test
used. Normal firmware restoration and the remaining four diagnostic cycles have
not yet been performed. No firmware source commit, push or deployment was made.
Evidence: test/fixture-test-upload.log, fixture-upload-off-check.log/summary,
fixture-loaded-bulb.log/summary, fixture-dashboard-summary.json and
fixture-hooks-test.log. Local-only source: workspace .tools/fixture-test.

### Energized fault handling and reset checks, November 29, 2026

The user confirmed the first lamp cycle lit steadily and switched off normally.
Three additional fault runs each passed all twelve automated checks, including
loaded measurements, GPIO HIGH -> LOW, healthy recovery while OFF, persistent
fault latch after recovery, continuous sampling, and no unexpected startup:

| Runtime diagnostic | Observed controller stop | Sample interval range |
| --- | --- | --- |
| 12 s injected acquisition failure | Sensor fault; 6815 ms after test start | 3000-3211 ms |
| 35 s HTTPS-worker pause, WiFi up | Backend lease fault; 19162 ms after test start | 3000-3240 ms |
| 35 s ESP32 station disconnect | Network fault; 6796 ms after test start | 3000-3219 ms |

Fault requests were sent about six seconds after each test started. The stop
numbers above are elapsed test-window times, not fault latency, scope measurements
or contactor release times. All three controller stops occurred before the 30 s
test cutoff. Meter reads and real STORED uploads recovered; no automatic ON
occurred. Backend pause and failed acquisition are explicit firmware injection,
not an actual Railway outage or physical UART disconnect. WiFi testing changes
only ESP32 station state, not the router/computer; computer-side Railway health
returned 200. The single-slot sample queue overwrote unsent data during outages.

One earlier dashboard-OFF attempt used a complete 30 s bounded window but its
browser click failed, so its remote-command check remains failed, despite ten
other checks passing. A prior identification-only attempt never armed. Computer
Use subsequently stopped because it could not confidently verify the browser
URL. No further browser automation was attempted. The user later reported a
manual OFF click during WiFi loss, but no matching command/ACK appeared in the
capture. The local backend defaults command expiry to 30 s, shorter than the link
hold plus TLS recovery; expiry is possible but was not independently confirmed.
The live OFF acknowledgment test is NOT yet passed.

After the fifth bounded window, the user switched both external supplies off.
A read-only esptool flash-identification/reset operation was performed without
writing/erasing flash. Startup inspection found GPIO LOW, unarmed, tests=0,
storage OK and all three OLEDs detected. The last accepted sequence before reset
was 256366; comparison to accepted post-reset sequence is pending. This verifies
software startup OFF after a reset, not electrical pin level before code runs,
a complete USB power-cycle test or brownout immunity.

The temporary bounded image remains installed, idle LOW. One connected manual
OFF/ACK test and exact normal V4 restoration are pending. No normal firmware source
change, commit, push, remote deploy or 30-minute soak was performed in these steps.
Evidence: test/fixture-sensor-fault.log/summary, fixture-backend-stall.log/summary,
fixture-wifi-fault.log/summary, fixture-before-reset.log, fixture-reset.log,
fixture-reset-off-check.log/summary and fixture-test-matrix-summary.json.

### Final fixture results and normal V4 restoration, November 29, 2026

This final status supersedes earlier pending entries. All five planned fixture
scenarios passed: loaded bulb response, connected dashboard OFF with V1 ACK,
injected sensor failure, HTTPS-worker stall and controlled ESP32 WiFi loss.
The 30-minute soak was excluded by the user. These are short supervised fixture
tests, not full electrical qualification or calibration.

| Check | Final result |
| --- | --- |
| First bounded bulb cycle | PASS: 59.1-59.3 W, 0.502-0.504 A; automatic OFF at 30000 ms; user confirmed steady light then OFF |
| Live dashboard OFF | PASS: exact command APPLIED and ACK HTTP 200; user confirmed bulb OFF before the cutoff |
| Sensor failure / recovery | PASS: controller stopped before test timer, status-only reports, readings recover, latch stays set |
| Backend-worker stall / recovery | PASS: sampling continues; stale backend lease stops output; uploads recover without automatic ON |
| ESP32 station loss / recovery | PASS: output stops; automatic reconnect and uploads recover; latch stays set |
| Controlled reset startup | PASS: GPIO LOW, unarmed, storage OK; observed accepted sequence 256366 -> 257203 |
| Exact normal V4 restore | PASS: backup SHA-256 matches original normal image; flash hash verified; ON disabled |
| Post-restore 90 seconds | PASS: 49/49 HTTPS replies 200; 29 intervals 3000-3001 ms; no unexpected reset |
| Restored OLED detection | PASS: all three detected on their assigned pin pairs |

The successful connected OFF test used command
8f55a250-5204-4aa8-8d07-80b8fd3533d9. Firmware recorded APPLIED, GPIO OFF,
and its matching /ack HTTP 200 (283 ms). The output window ended by OFF-command at
19343 ms, before the 30-second cap. Loaded readings were 60.4-60.6 W and
0.506-0.508 A. All eleven automated checks passed. The earlier failed browser
attempt and unacknowledged offline click remain recorded; they are not counted
as successful command tests. No further browser automation was attempted after
Computer Use stopped for URL-verification reasons.

Only the application at 0x10000 was restored; NVS was not erased. Normal startup
identified pzem-v1-reliable-4, ON_enabled=0, storage OK. The first observed accepted
sequence after restoration was 258053, above the last
observed pre-restore sequence 257222. This supports sequence
persistence across both controlled resets. One expected initial startup was
observed at +0.547 seconds; no unexpected startup, panic,
brownout or watchdog event was observed. Heap readings were
168040-170564 bytes. All observed GPIO status lines were
OFF. PZEM AC remained OFF, so sensor ERROR / PZEM UNAVAILABLE and accepted
STATUS_ONLY heartbeats are expected, not a failed measurement test.

Final device state: normal V4 running, ON disabled, external 24 V and PZEM AC
reported OFF, USB connected. The temporary armed-test profile and fault-injection
commands are no longer running. Normal source/config files match the pre-test
version; no new production firmware or UI implementation change was needed.
Local additions are ignored bounded-test tools, 55 host checks, evidence logs and
this report. Existing unrelated working-tree changes were preserved. No commit,
push, deployment, key rotation or energy-counter reset was performed.

Remaining qualification: independent reference-meter comparison, pre-software
GPIO waveform/brownout and power-path tests, physical contact feedback, verified
suppression/interface documentation and the deferred soak. No battery path was
installed. Suppression/wiring readiness was user-confirmed rather than inspected.
The fault-injection and single-slot queue limits described above still apply.

Evidence: test/fixture-remote-off-connected.log/summary,
fixture-restore-upload.log, fixture-restored-normal.log/summary and
fixture-final-checks-summary.json. Temporary source and private rollback image
remain in Git-ignored workspace folders; do not publish them.


## Real ML capture: USB interruption checkpoint (2026-11-29)

Five independent 60 W bulb captures and one fan capture passed all ten capture
checks. They are stored as real, operator-labeled sessions under ignored
`tests/system/datasets/`; no ML accuracy result is claimed from this dataset.
Two further fan attempts lost USB communication during their ON windows. The
batch stopped after each failure; neither interrupted attempt counts as usable
training data. The second is saved as DISCARDED / CAPTURE_FAILED by the recorder.

After the second interruption, the operator reported USB and RESET untouched.
The per-boot fixture counter was 1 before the loss and 0 after the external
supplies were switched off. This indicates a restart within that interval; its
cause and reset reason were not captured. Windows subsequently reported the
CP210x bridge OK, with no matching recent USB/PnP event found. The operator
reported using a hub/dock/monitor USB path. Direct computer USB is the next
isolation step. Loaded fan operation is not qualified by the earlier idle checks.

The recorder was fixed so failed OFF/STATUS cleanup writes preserve the error
report and close the port instead of masking the original communication failure.
Five hardware-free cleanup regressions and three capture-quality tests passed.
The real evaluator excluded the discarded run and returned INSUFFICIENT_DATA:
five usable lamp sessions, one usable fan session, accuracy and F1 unset.

At this checkpoint, with both external supplies reported OFF, the exact original
normal V4 application image was restored at 0x10000 without erasing NVS. Startup
reported ON_enabled=0 and storage OK. The subsequent 60-second observation passed:
GPIO OFF, one expected boot, no unexpected reset, 29/29 HTTPS 200 replies,
19 sample intervals of 3000-3001 ms, and all three OLEDs detected. PZEM unavailable
is expected with its AC off. Normal firmware source and frontend design were not
changed. Further powered collection waits for connection troubleshooting.

Evidence remains local: workspace `reviews/ml-fan-second-failure-inspect*`,
`reviews/ml-pause-normal-*`, and repository `tests/system/datasets/raw/fan-03*`.
No commit, push or deployment was performed.


## ML acquisition checkpoint (2026-12-01): normal firmware restored

The local model was trained only on the frozen fifteen real recordings: five
lamp, five fan, and five phone-charger sessions. The saved JSON model reloaded
successfully. Fresh validation recordings were excluded from training and no
fresh validation predictions were examined. Seven planned validation captures
are available (two phone, five untrained air purifier); two fan and two lamp
validation recordings remain missing. Both new fan attempts lost serial feedback
and are DISCARDED / CAPTURE_FAILED, not accuracy trials.

The recorder now requires a complete start message within three seconds, aborts
when fresh fixture status is absent for eight seconds, and refuses to use cached
pre-test LOW status as final OFF confirmation. Eight hardware-free serial
regressions, three capture-quality tests and the signal-mode dataset-refusal
check passed. These host changes do not alter frozen ML code or training inputs.

A no-load diagnostic with PZEM AC ON and 24 V OFF did not arm because the meter
was unavailable; the health gate correctly kept GPIO LOW. For the next diagnostic
the operator reported the coil disconnected, OUT+/OUT- empty, and both supplies
ON. The meter nevertheless observed 23.0 W / 0.199 A. The unexpected-load guard
sent OFF, ending the window by OFF-command at 6034 ms, and fresh GPIO LOW was
confirmed. This contradicts the expected no-load fixture state; no physical
wiring cause has been established. No more powered load tests are planned before
reviewing accessible low-voltage connections with mains protection closed.

After both external supplies were confirmed OFF, the exact original normal V4
application was restored at 0x10000 without erasing NVS. Boot identified
pzem-v1-reliable-4, ON_enabled=0, storage OK. The subsequent 60-second check passed:
30/30 HTTPS 200 replies, nineteen sample intervals of 3000-3001 ms, GPIO OFF,
one expected initial boot, no unexpected reset, and all three OLEDs detected.
PZEM unavailable is expected while its AC is OFF. The temporary test image is no
longer installed. Source/model changes remain local; no commit, push, deployment,
energy-counter reset or production-model retraining was performed.

Evidence is in the workspace reviews/ml-signal-only-24v-off-01*,
reviews/ml-signal-coil-disconnected-01*, reviews/ml-isolation-normal-restore.log,
and reviews/ml-isolation-normal-verification*. Training/collection progress is
in ignored tests/system/datasets and tests/system/results/frozen-real-model.json.


## Second MOSFET USB signal and Railway/frontend check (2026-12-01)

Operator confirmed USB only, PZEM TX/RX disconnected, AC/24 V OFF, and MOSFET 2
PWM/GND on GPIO23/logic GND. One isolated 500 ms pulse was requested; serial GPIO
readback showed GPIO23 HIGH then LOW and GPIO25 LOW throughout. The independent
firmware cutoff was enabled. No switched 24 V output, coil operation, or exact
external pulse waveform was measured. The diagnostic was removed immediately.

Restored `pzem-v1-reliable-4-park2` with ON disabled and GPIO23 parked LOW. The
60-second observation passed: 30/30 HTTPS 200 replies,
19 sample intervals of 3000-3001 ms, one expected initial boot and no unexpected
reset/panic/brownout. All three OLEDs were detected and the operator confirmed
all three pages returned. Channel 2 had 16 server-confirmed
STATUS_ONLY heartbeats and all observed GPIO23 statuses were LOW.

The optional parked-channel profile adds sensor-unavailable/OFF status only;
channel-2 metering and ON control are not implemented. No measurement fields are
fabricated. An unexpected HIGH readback is reported ON, separately from physical
feedback UNKNOWN. An initial contract test caught that the backend preserves the
last known output on an UNKNOWN report; GPIO readback is now reported directly.

Native checks passed: 8233 controller, 27 legacy protocol, OLED cases, exact-packet
disposable backend and live-ML contracts, plus 19 parked-channel protocol checks
and its two-channel disposable backend contract. These synthetic integration
packets were never uploaded to Railway.

Deployed frontend verification retained both breakers in Demo Panel, selected
Breaker 2, and observed fresh contact/OFF, six faulted measurement cards, zero
historical source readings, disabled channel-2 control and model READY version
load-knn-v1-20261202T035625Z. Live guessing correctly remains NO_RECENT_DATA with
the PZEM disconnected. Frontend visual design was unchanged. No new live ML
accuracy or full second-breaker functionality is claimed.

Build/upload used explicitly selected `esp32dev_parked_channel2`; default
`esp32dev` remains channel-1-only. Evidence: test/mosfet2-*.log and ignored
test/mosfet2-final-summary.json, with original private binary backup retained in
the workspace. All changes remain local; no Git commit/push or code deployment.


## Two bounded MOSFET tests and normal restore (2026-12-02)

Before the diagnostic, a 35-second passive serial capture sent zero host UART
bytes and observed 12 valid PRIMARY PZEM readings: 119.5-119.8 V, 0 A and 0 W,
no invalid reading or reset marker, and 23/23 HTTPS 200 replies.
This verifies meter 1 on the installed GPIO16/17 configuration. It does not test
meter 2 on RX0/TX0; normal firmware has no second meter driver and UART0 is USB/debug.

Operator confirmed both supplies OFF and PZEM UART0 wires disconnected for the
upload. Channel 1 used the existing enclosed 60 W bulb/24 V coil fixture.
MOSFET 2 OUT+/OUT- were confirmed empty and its second coil disconnected.
Both supplies were then operator-confirmed ON before the supervised cycles.

The isolated diagnostic passed 41 native interlock, 30-second cutoff, one-cycle,
arm-expiry, OFF and rollover checks and built with PlatformIO. Firmware uses
an independent ESP timer cutoff, a secondary loop cutoff, five-second watchdog,
both outputs LOW at startup, short explicit arming and one cycle per channel
per boot. Only one output can be active. Ordinary ON is unsupported.

Channel 1: GPIO25 HIGH was observed in 31 status lines; firmware logged
automatic OFF at 30001 ms, and final fresh GPIO25/GPIO23 readback was LOW.
GPIO23 stayed LOW throughout. Operator confirmed bulb lit then went out
automatically. This is an operator-observed physical bulb-switching test.

Channel 2: GPIO23 HIGH was observed in 30 status lines; firmware logged
automatic OFF at 30001 ms, and both final GPIO readbacks were LOW. GPIO25 stayed
LOW throughout. Operator confirmed the MOSFET 2 indicator turned on and then off.
This is an unloaded control/indicator test: the second coil and loaded output
switching were NOT tested. There was no independent output-voltage, contact
feedback or oscilloscope pulse-width measurement.

After operator confirmation that AC and 24 V were OFF, the exact tested normal
`pzem-v1-reliable-4-park2` image was restored at 0x10000 without erasing NVS.
Its SHA256 is F12E04188FDD7DB804FAC1C8F09B7B78711AF6E9EE96F231A8F8FA5960F8E4EE.
Boot reported ON_enabled=0 and storage OK. The 60-second observation passed:
21/21 HTTPS 200 replies, 19 sample intervals of
3000-3001 ms, one expected initial boot,
no unexpected reset/panic/brownout, both outputs OFF/LOW, and all three OLEDs
detected. PZEM unavailable is expected with AC OFF.

The standalone diagnostic paused OLEDs, PZEM sampling and networking. Its ON/OFF
cycles were not sent to Railway as telemetry; no frontend switching or live-ML
accuracy claim is made from those cycles. Normal firmware source was unchanged.
Final state: normal firmware running with ON disabled, external supplies OFF,
USB connected, second coil disconnected and PZEM UART0 wires disconnected.

Evidence: ignored test/dual30-*.log and test/dual30-final-summary.json, plus
workspace reviews/pzem-rx0-passive-01*. All additions remain local; no Git commit,
push, backend/frontend code deployment, key rotation or energy-counter reset.


## Two-PZEM firmware integration; second meter unresolved (2026-12-02)

Implemented and flashed `pzem-v1-reliable-5-two-pzem` from optional profile
`esp32dev_two_pzem`. Meter 1 uses UART2 RX16/TX17; meter 2 uses UART1 RX26/TX27.
Both outputs remain ON-disabled and GPIO23 is held LOW. Each meter has its own
reading/validity, and meter 2 expires after 6500 ms. Both UARTs are owned by the
control task and each failed read stops on its first failed getter. Snapshots
are copied to the network/OLED workers. OLED 1/2 show independent measurements;
OLED 3 shows connection and GPIO state. Frontend design/backend code unchanged.

Native checks passed: 8233 controller assertions, 27 legacy protocol assertions,
legacy OLED and disposable backend/live-ML contracts, plus 98 new checks for
meter isolation, getter failures, staleness/rollover, zero load, OLED separation,
and ON rejection. Actual generated two-channel packets passed a disposable
backend contract covering separate history, sensor faults/recovery, duplicates,
true zero and rejected channel-2 ON. Synthetic packets were not sent to Railway.

User confirmed both supplies OFF before upload and GPIO26/27 wiring. The 25s
startup check passed with ON_enabled=0, storage OK, all three OLEDs detected,
8/8 HTTPS 200 replies and both sensors correctly unavailable with AC OFF.
After user confirmed PZEM AC ON and 24 V OFF, a 60s check observed valid meter 1
readings (latest 119.5 V, 0 A/0 W) but zero valid meter 2 readings.
All 38/38 HTTPS requests succeeded; primary uploads were STORED and meter 2
was STATUS_ONLY/sensor ERROR. Sampling remained 3000-3001 ms; no reset or ON
command was observed. The live two-meter check FAILED its meter-2 readiness
requirements. Meter 2 must not be represented as demonstrated or working yet.

User reports meter 2 5 V/GND and AC are connected, with only its RX LED blinking;
divider details remain under review and no multimeter is available. The firmware
remains installed to support diagnosis. Earlier automated second-MOSFET testing
had empty outputs; the user separately reports hearing its contactor operate.
That report is an operator observation, not independent physical feedback.

Evidence: ignored test/two-pzem-*.log and test/two-pzem-initial-summary.json.
Image SHA256: DFD4FE6EE549783B0B8882D10196D1E7962624E885FB5AB7A77538329F32551C.
Original local source/docs were backed up. No commit, push, code deployment,
energy-counter reset, key rotation, or output ON activation was performed.


## Second PZEM connection resolved; both meters live (2026-12-02)

This supersedes the earlier SECOND_METER_NO_RESPONSE checkpoint. The operator
reported PZEM 2 RX was not fully inserted at ESP32 GPIO27. After reseating it,
both communication LEDs flashed. No firmware change or new upload was needed
for the recovery; the same tested two-meter source/image remains installed.

The subsequent 60-second STATUS/READ-only recheck passed every readiness check:
both meters returned valid readings, both channels were independently confirmed
STORED by Railway, all 37/37 HTTPS requests succeeded, polling succeeded,
sampling intervals were 3000-3001 ms, and no reset/crash was observed.
GPIO25 remained commanded OFF; all GPIO23 status readbacks were LOW with ON
disabled. Primary STORED confirmations: 20; secondary:
20. Invalid/stale messages during this capture: primary
0, secondary 0.

Latest captured values:
- Meter 1: 119.4 V, 0.0 A, 0.0 W,
  59.9 Hz, 0.019 kWh accumulated counter.
- Meter 2: 119.8 V, 0.0 A, 0.0 W,
  60.0 Hz, 0.033 kWh accumulated counter.

Distinct accumulated counters and separate server confirmations support correct
channel separation. These are no-load communication/display results, not an
independent reference-meter or loaded CT accuracy qualification.

The signed-in deployed frontend was observed on Demo Panel / esp32-1-ch2:
Connected, receiving sensor measurements, output OFF, six Normal measurement
cards (approximately 120 V, 0 A/0 W, 60 Hz, 0.033 kWh), with new channel-2 history.
The model showed READY and No active load for breaker 2. Channel-2 remote control
remains disabled. The operator confirmed OLED 2 now shows voltage/current, with
zero current expected while the contactor is OFF.

No ON command, output pulse, reset or upload was sent during the recheck. Both
ON paths remain disabled. The prior stated fixture was PZEM AC ON, 24 V OFF,
USB connected. Exact UART-voltage margins remain unmeasured; no new loaded-meter,
contactor, ML-accuracy or soak result is claimed. Frontend design was unchanged.

Evidence: ignored test/two-pzem-live-02.log, test/two-pzem-live-02-summary.json,
test/two-pzem-final-summary.json and workspace copies under reviews/. Original
failed evidence was preserved. No commit, push or code deployment was performed.


## Independent dual-control demo: local checks and disarmed startup (2026-12-02)

Added an explicit optional dual-demo profile. Per-channel controller IDs and
separate journals route commands/ACKs independently; wrong-channel UUID reuse
cannot replay an action or report the other output. Each hardware output has an
independent ESP timer cutoff, a 30-second maximum ON and a five-second OFF
cooldown. Repeated ON does not restart the timer. Reset boots LOW/disarmed; a
local ARMDEMO opens a five-minute session only while both channels are healthy.
Hardware and policy both enforce the lease/limits. Ordinary serial ON is blocked.
OFF remains available; a sensor fault affects its own channel, while shared
network/runtime faults stop/disarm as appropriate. Journals retain the old binary
layout/version and primary sequence key; no NVS erase was performed.

PASS: 103 new native dual-control checks covering routing, replay, timer races,
failure to start a timer, automatic cutoff independent of the control loop,
cooldown, lease/rollover, separate sensor faults, storage failures and reboot.
PASS: existing 8233 controller, 27 protocol and 98 two-meter assertions plus
OLED and disposable backend/live-ML contracts. The new actual-backend contract
passed independent ON/OFF ACKs, duplicate ACK without stale ON restoration,
reported firmware version, disarmed rejection, pending-ON cancellation and owner
checks. Synthetic data stayed in disposable local databases, not Railway.

The local frontend uses James's current reviewed/merged design, with all 14 CSS
files unchanged. 36 frontend tests, lint and production build passed. ON control
requires the selected controller to report the exact demo firmware. OFF remains
available despite stale/offline telemetry or capability/command-list failures;
a pending ON exposes OFF cancellation. Existing user .env files were preserved.
The local proxy /backend/health and frontend both returned HTTP 200.

After the operator confirmed AC and 24 V OFF, the tested image was flashed at
0x10000. Its SHA256 is
4B7A6A9D038B3398321021FB7410899B7C6B75A6BB397ABE6B7652690ACB09E1.
A 60-second STATUS/READ-only startup check passed: both GPIOs LOW, DISARMED,
both journals/timers ready, expected sensor ERROR with AC OFF, three OLEDs
detected, 30/30 HTTPS 200 replies, near-three-second sampling and no observed
unexpected reset/crash. No ARM or ON command was sent during this checkpoint.

Powered dashboard switching, loaded channel isolation and live ML rehearsal are
still pending. Local firmware/frontend changes and prior files were backed up;
no Git commit/push, hosted code deployment, key rotation or energy reset occurred.
Evidence: workspace reviews/dual-demo-upload-01.log, dual-demo-boot-01* and the
new reproducible test sources under Firmware/test. See Frontend/LOCAL_DEMO.md.

## Live dual-breaker Railway control checkpoint (2026-12-02)

Both real disarmed ON requests were rejected by the ESP32 and acknowledged in
the signed-in local frontend. Both logical breakers then passed authenticated
ON and explicit OFF with separate command UUIDs, correct GPIO routing and the
sibling output OFF. Automatic OFF was observed on both: channel 2 logged 30000
ms; channel 1's control/log observation was 30470 ms. Exact physical hardware
cutoff timing is not independently instrumented. Both meters reported healthy;
meter 1 tracked approximately 60 W with the bulb and zero afterward, while
meter 2 remained unloaded. Railway's ready model correctly identified lamp.
This is one appliance checked, not a general ML accuracy result.

Network results were 58/58, 77/77, 58/58 and 82/82 HTTP 200 across the four
captures. No crash/reset was observed. The first bulb capture FAILED its strict
sampling check (3358 ms maximum versus 3300 ms). Subsequent captures with less
frequent serial status output passed at 3000-3001 and 3000-3132 ms; the earlier
failure is preserved and the cause is not conclusively isolated.

The 24 V supply was initially intended to be OFF for the later GPIO checks, but
approximately 61 W was observed during the channel-1 ON. Further ON testing
stopped. The operator clarified 24 V had remained ON, then confirmed PZEM AC
and 24 V both OFF with USB connected. OFF-only DISARM and fresh status verified
both outputs LOW/DISARMED. Do not describe these as verified unpowered-coil
tests or as independent contact-position/coil-suppression qualification.

No new firmware, reset, model training, commit/push or hosted code deployment
occurred. The serial helper now supports lower-rate observation and clears old
input; an OFF-only cleanup helper was added. Fan/charger live classification,
untrained-load rejection and loaded second-meter accuracy remain pending; the
30-minute soak remains deferred. Full results and raw captures are under test/;
see test/dual-demo-live-results-2026-12-02.md for exact UUIDs and limitations.

## Live fan classification (2026-12-02)

Railway correctly identified the real lowest-speed fan while meter 1 read about
21 W. The operator confirmed spinning and automatic shutoff. The channel-1
command was APPLIED, automatic OFF logged at 30000 ms, meter readings returned
to zero and channel 2 stayed OFF/unloaded. All 67/67 HTTP requests succeeded;
no crash/reset was observed. Sampling FAILED the unchanged 3300 ms ceiling:
one 3448 ms interval occurred before ON, following ARM/STATUS/READ output.
This is preserved, not relabeled a pass. OFF-only DISARM cleanup verified both
GPIOs LOW; the operator then confirmed both external supplies OFF and USB on.

Fixed a local frontend bug discovered during testing: the AI and learning
sibling panels had identical React keys and could accumulate stale visible
panels when changing breakers. Distinct key prefixes fixed it; six alternating
live selections each retained exactly one of each panel. All 36 frontend tests,
lint/build passed and all 14 CSS files were unchanged. The serial observer now
avoids an immediate redundant STATUS/READ after ARM; no firmware was changed.
See test/dual-demo-fan-live-01-result.md and raw captures for details. Lamp/fan
live results are appliance observations, not a general ML accuracy estimate.
No model retraining, Git commit/push or hosted code deployment occurred.

## Live phone charger classification (2026-12-02)

PASS for this observed charging state. The meter ramped from 3.7 W through a
24.5 W peak and settled near 19 W. Railway withheld a label while the load was
changing, then identified phone charger with model load-knn-v1-20261202T035625Z.
No training data or model was changed. The heuristic vote-share score is not a
general accuracy estimate. Lamp, fan and charger have each produced the correct
live label in this fixture; the untrained air-purifier check remains pending.

Real channel-1 ON was APPLIED, automatic OFF logged at 30000 ms, meter readings
returned to zero, and the frontend changed to No active load. Channel 2 stayed
OFF/unloaded. All 67/67 HTTP requests succeeded, no crash/reset was observed,
and 35 sampling intervals were 3000-3001 ms with the adjusted serial observer.
Earlier timing failures are preserved; no worst-case bound is claimed.
OFF-only DISARM cleanup verified both GPIOs LOW/disarmed. External supplies
were last confirmed ON; their post-test OFF state remains unconfirmed here.
See test/dual-demo-charger-live-01-result.md and raw evidence. No firmware
upload/reset, Git commit/push, retraining or hosted code deployment occurred.

## Final live ML checkpoint: Unknown failure retained (2026-12-02)

The untrained lowest-speed air purifier was incorrectly identified as phone
charger at approximately 6.9 W. The operator confirmed the purifier ran and
stopped automatically. Unknown rejection FAILED. Automatic OFF logged at
30000 ms, channel 2 stayed OFF/unloaded, 68/68 HTTP requests succeeded and
sampling was 3000-3002 ms with no observed crash/reset. OFF-only cleanup and a
final supply-OFF observation verified both GPIOs LOW/DISARMED; both external
supplies were confirmed OFF with USB connected. The final observation saw
expected unavailable meters and 9/9 HTTP 200. No further ARM/ON was sent.

Diagnosis found legacy fan recording #3 has seven 0 W samples and one 24.5 W
sample despite cached quality OK. Adding its features to a local reproduction
widens classifier distance scales and reproduces the purifier-to-charger error.
The verified 15-example model rejects the captured purifier as Unknown. A local
16-example candidate excluding only #3 while retaining the valid legacy lamp
passed 11 frozen regression recordings and four current live-capture replays.
This is an approximate local reconstruction, not exact Railway retraining or
fresh blind validation. No thresholds or frozen data/code were changed.

The operator explicitly chose KEEP THE CURRENT RAILWAY MODEL. Session #3 was
not discarded, no model was retrained/promoted and the failed purifier data was
not added to training. The model remains load-knn-v1-20261202T035625Z; Unknown
handling remains unreliable for this test. The known lamp, fan and charger
labels worked in observed live runs; no general accuracy claim is made.

See test/dual-demo-live-rehearsal-final-2026-12-02.md, raw captures, local
diagnosis/candidate JSON and curated-model-decision-2026-12-02.json. Loaded
meter-2 accuracy and physical contact feedback remain unqualified; the soak
remains deferred. No Git commit/push or hosted code deployment occurred.

## PowerBoost / computer-USB continuity test (2026-12-02)

PASS for the observed cycle: no reporting interruption or controller restart
was observed when computer USB was removed and restored. Operator confirmed
PowerBoost 1000C, a 3.7 V battery, output 5V/GND to the ESP32 board 5V/GND,
PowerBoost charger input unplugged, PZEM AC/24 V OFF and all three OLEDs staying
on during unplug/replug. COM3 disappeared and returned as expected.

The 8:40 read-only Railway capture had 247/247 successful observer requests,
zero offline observations and both GPIOs reported OFF throughout. Maximum
controller-contact gap was 3.592 s versus baseline 3.483 s; channel 1/2 telemetry
gaps were 3.586/3.561 s. The conservative explicitly confirmed battery segment
was 96.051 s; actual battery operation started earlier between human markers.
Do not describe the whole capture as battery-only duration or zero-ms handoff.
The runtime sample counter continued 185-187 to 408-412, consistent with elapsed
time and supporting no MCU reboot. Final serial status verified LOW/DISARMED,
expected unavailable meters, healthy journals/timers and 9/9 HTTP 200.

Added a separate read-only local power-test page and five targeted analyzer
tests (all passed); new frontend files passed lint. No firmware/ML/model change,
Git commit/push or hosted deployment. Computer USB is reconnected, battery
remains connected and PowerBoost charger/PZEM AC/24 V remain OFF. See
test/powerboost-continuity-result-01.md and raw JSON/log evidence for limits.

## Breaker 2 bulb-connected display/OFF baseline (2026-12-02)

PASS for the live data/display path. With PZEM AC ON and the second bulb
operator-confirmed OFF, the selected esp32-1-ch2 dashboard showed Connected,
six Normal cards and fresh data: approximately 121.3 V, 0 A, 0 W, 60 Hz,
0.033 kWh retained counter and PF 0. Serial agreed and channel 2 repeatedly
received STORED confirmations. Both meter sensors were OK; both GPIOs stayed
LOW/DISARMED. All 38/38 HTTP requests succeeded, sampling was 3000-3040 ms,
and no crash/reset was observed during the 60-second read-only check.

No ARM/ON/reset/flash was sent. The unlit bulb explains the zero-load result;
loaded CT/current/power accuracy is still unverified. No code/model changes,
Git commit/push or deployment occurred. See test/breaker2-bulb-readonly-01-result.md.

## Breaker 2 loaded bulb check: electrical PASS, ML label incorrect (2026-12-02)

The operator confirmed an enclosed bulb fixture, covered mains, 24 V DC ON and
the same coil protection as breaker 1, then authorized ON. Exactly one channel-2
Railway command was APPLIED with GPIO1 OFF/GPIO2 ON. PZEM2 and its selected
dashboard showed approximately 120.5 V, 0.51 A, 61.3-61.4 W and PF 1.00 after
an initial 47.4 W sample. Energy counter advanced 0.033 to 0.034 kWh. Meter 1
remained at zero load. Automatic OFF logged at 30000 ms; the operator confirmed
the second bulb lit then went out, with breaker 1 staying OFF. Readings returned
to zero. Both outputs were subsequently verified LOW/DISARMED by OFF cleanup.
All 68/68 HTTP requests and readiness checks passed; 35 sampling intervals were
3000-3173 ms, with no observed crash/reset. Absolute meter/CT accuracy and coil
suppression were not independently qualified. External supplies were last ON.

ML incorrectly labeled this bulb fan. The on-demand features estimated only
13.93 W added power while the meter showed about 61.3 W, consistent with a
partial-startup baseline near 47.4 W. This is a diagnostic inference; exact
cloud source/window was not retrieved. Offline reference replay of actual
PZEM2 values with frozen local code/model used baseline 0 and returned lamp.
No deployed fix or Railway model change was made; the failed cloud label is
preserved. The user's choice to keep the current model remains in effect.

See test/breaker2-bulb-loaded-01-result.md and its seven evidence files. No code
upload, Git commit/push, hosted deployment, training or energy reset occurred.

## Final-wiring rehearsal checkpoint (2026-12-02): physical channel-2 failure

Original v6 was hash-verified restored after a temporary OFF-only station-loss
probe. One intentional normal-image EN restart passed, including all three
OLEDs and both GPIOs LOW/disarmed. Startup had 31/31 HTTP 200 responses.
The instrumented OFF-only Wi-Fi test recovered from 35.141 s station loss,
continued 12 unavailable-meter sampling attempts and resumed telemetry/polls.
It does not qualify an unmodified-image AP outage or an energized Wi-Fi trip.

After meter AC recovered and the operator signed in again, Demo Panel was
explicitly selected instead of the spare unassigned controller. Channel 1 ON
and manual OFF were APPLIED, with channel 2 remaining OFF. Channel 2 ON was
APPLIED and auto-OFF logged at 30000 ms, but PZEM2 stayed at 0 W and the bulb
remained dark despite the operator reporting 24 V ON. This physical load check
FAILED. The first powered capture had 118/118 HTTP 200, sampling 3000-3216 ms,
and no crash/reset. A user-requested repeat again had APPLIED ON / 30000 ms
auto-OFF but no MOSFET indicator, coil click or bulb. It had 68/68 HTTP 200 and
one 3307 ms interval, which FAILED the existing 3300 ms cadence limit.

Both sessions ended with successful OFF-only cleanup: both GPIOs LOW/disarmed.
External supply-OFF confirmation and physical wiring diagnosis remain pending.
No additional ON is planned before diagnosis. These results do not supersede
the earlier successful loaded test; they record a new failed final-fixture run.
The current ML model remains unchanged, with previously observed wrong labels.

Procedure: ../DEMO_STARTUP_CHECKLIST.md. Evidence and scope:
test/final-demo-rehearsal-2026-12-02.md and the preserved rehearsal-* captures.
No Git commit/push, hosted deployment, NVS erase or model retraining occurred.

## Final rehearsal follow-up (2026-12-02): operating sequence restored

The user confirmed MOSFET2 on GPIO23 of the same ESP32 as the three OLEDs.
No selected-profile GPIO conflict was found. Wiring attention temporarily left
PZEM2 unavailable; the ARM guard correctly refused before ARMDEMO/ON. The UI
also disabled ON and displayed unavailable live readings. Subsequent OFF-only
polling verified PZEM2 recovered, with both outputs LOW/disarmed. No interlock
was bypassed and no normal firmware code change/upload was made in this phase.

The user requested breaker 1 followed by breaker 2. Both Railway ON commands
were APPLIED with the other channel OFF; each logged automatic OFF at 30000 ms.
The user confirmed breaker 1's indicator and coil click, then breaker 2's
indicator, click and bulb ON followed by automatic OFF. PZEM2/dashboard showed
about 0.51 A / 63 W (stable raw samples 62.9-63.1 W, PF 1), then returned to
zero. Breaker 1 was unloaded. The user attributed restoration to tightening
wiring here and there; the individual faulty connection was not isolated.
Earlier no-indicator/no-load failures remain preserved rather than overwritten.

The successful physical sequence had 115/115 HTTP 200 and no reset/crash, but
one 3307 ms sampling interval FAILED the unchanged 3300 ms limit following a
STATUS dump (60 intervals, minimum 3000 ms). Both cutoff events still executed.
A separate 65-second idle passive read, without serial requests, passed with
22 intervals at 3000-3002 ms and 41/41 HTTP 200. That supports, but does not
prove, a monitoring-overhead explanation and does not erase the powered-run
cadence failure. No firmware changes or relaxed thresholds were used.

OFF-only cleanup verified both GPIOs LOW/disarmed. The operator confirmed
PZEM AC and 24 V OFF with USB/PowerBoost connected. A final 15-second observation
passed: both outputs LOW/disarmed, meters unavailable as expected, 10/10 HTTP
200, no ON/ARM/reset. The dashboard showed OFF and disabled ON for the unpowered
meter. The exact original v6 image hash remains unchanged. This is safe idle,
not full controller/battery power-off. The local Vite dashboard remains running.

Startup/shutdown procedure: ../DEMO_STARTUP_CHECKLIST.md. Full result and scope:
test/final-demo-rehearsal-2026-12-02.md. The 35.141-second Wi-Fi result remains
OFF-only instrumented station loss/recovery; an unmodified-image AP outage and
energized-load trip were not qualified. Current Railway ML remains unchanged
with previously observed misclassifications. The 30-minute soak stays deferred.
No Git commit/push, hosted code deployment, NVS erase or model retraining.

## Requested simulated Wi-Fi outage repeat: PASS (2026-12-02)

The operator confirmed the wiring secured, declined further investigation of
the earlier timing miss and requested a mimicked disconnect because router
controls were unavailable. A verified OFF-only current-source diagnostic was
temporarily uploaded. Its ARM guard refused permission. One 35-second station
disconnect produced 35.031 s observed link loss and 12 sampling attempts with
PZEM AC OFF. Automatic association recovered; three telemetry uploads and
three command polls succeeded. All 11 observed requests returned HTTP 200;
both outputs remained LOW/disarmed and no unexpected reset/crash occurred.

The exact original pzem-v1-dual-demo-6 app was restored at 0x10000 and esptool
verified the written data. SHA256 remains
4B7A6A9D038B3398321021FB7410899B7C6B75A6BB397ABE6B7652690ACB09E1.
A 30-second normal-profile check passed: both outputs LOW/disarmed, healthy
journals/timers, meters unavailable as expected with AC OFF, 19/19 HTTP 200,
no unexpected reset and no ARM or ON command. USB/PowerBoost remains connected.

This completes the accepted simulated station-outage test. It does not qualify
a true AP outage on the unchanged image, RF interference or an energized-load
trip. The diagnostic was not left installed. Existing timing/fixture failures
remain preserved; no threshold or normal firmware change was made. NVS was not
erased. No Git commit/push, hosted deployment, model training or credential
change occurred. See test/wifi-simulation-02-result.md and its raw evidence.
