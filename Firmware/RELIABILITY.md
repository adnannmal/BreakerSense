# Firmware V1 integration and reliability

Local implementation for BreakerSense, November 22, 2026. No ML dependency.

Updated November 29, 2026: `pzem-v1-reliable-3` is compatible with Darren's backend
at `12d55ca` (live appliance classification and power alerts). The ESP32 continues
using the device V1 API; classification stays on the backend, and the firmware
does not call user-authenticated ML endpoints.

## Behavior

- GPIO25 starts commanded OFF. ON is disabled by default in every supplied build.
  `BREAKER_ENABLE_OUTPUT_ON=1` is an explicit build-time change for a reviewed bench setup.
- Only the Arduino control task accesses the PZEM, output, and Preferences/NVS.
  HTTPS uses a separate FreeRTOS worker at idle priority on core 0, allowing that
  core's idle task to service its watchdog during CPU-bound TLS work. A slow DNS lookup, TLS exchange,
  command poll, or upload does not run in the sampling loop.
- Meter sampling targets 3 seconds. The first failed PZEM read ends that sample,
  avoiding six accumulated UART timeouts. Invalid, nonfinite, or out-of-range data
  sends `sensor_ok:false` without measurement fields; zero load is valid data.
- Both serial and remote ON require Wi-Fi, valid time, a valid meter sample less
  than 6.5 seconds old, successful telemetry AND polling within 15 seconds,
  healthy storage, initialized worker/watchdog, and no latched fault.
- A Wi-Fi/time/sensor/storage fault, failed API operation, or expired backend
  lease commands OFF. A fault while ON latches; recovery never automatically
  turns the output back ON. Local `RESET` clears a recovered latch while OFF.
  A new command is still required. A reboot also starts OFF.
- The control task has a 5-second panic watchdog. This is a reset mechanism,
  not a substitute for an external default-OFF circuit and independent protection.
- Command IDs and results are stored in a checksummed, versioned 16-entry NVS
  journal before actuation. Repeated IDs resend their result without driving
  GPIO. An interrupted command is rejected after reboot rather than executed again.
  OFF remains available if storage fails or the journal fills. Active/unacknowledged
  records are never evicted to make room for another ON command.
- Valid command deadlines use strict V1 UTC formatting, conservative whole-second
  expiration, and a maximum remaining lifetime of 300 seconds. The backend's
  default 30-second command lifetime is compatible.
- Acknowledgments report APPLIED/REJECTED/FAILED and the commanded GPIO level.
  GPIO latch readback is checked. Physical contactor feedback always remains UNKNOWN.
- Telemetry includes all six PZEM fields, firmware version, JSON-safe sequence
  numbers, and sample time once synchronized. Sequence blocks of 1,024 are reserved
  in NVS so a normal reboot skips unused numbers rather than reusing them.
- Valid readings also include computed `apparent_power_va = voltage_v * current_a`.
  Sensor-fault reports omit all measurements, including this derived field.
- Upload acceptance requires the matching controller, integer sequence/channel,
  boolean duplicate flag, and a result consistent with the sample: STORED or
  STORED_OUT_OF_ORDER for measurements, STATUS_ONLY for sensor faults. A valid
  duplicate acknowledgment is accepted without assuming a channel result exists.
- Serial upload diagnostics report result, sequence, sensor validity and sample
  age. STATUS includes successful telemetry/poll counts, API errors and last accepted
  sequence. HTTP 200 alone is not treated as successful telemetry ingestion.
- Telemetry has a one-slot latest-sample queue. Replaced samples are counted in
  `overwritten`. This bounds memory and avoids an outage backlog. It is **not**
  lossless acquisition; 3-second sensing does not guarantee 3-second database arrivals.
- Acknowledgments retry their immutable result with backoff. Failed telemetry is
  dropped in favor of a fresh sample; it is not replayed with an old output state.
- HTTPS retains CA verification, bounds response bodies to 8 KiB, limits JSON depth,
  checks controller/sequence/channel results, uses explicit socket/TLS timeouts,
  reuses the worker-owned TLS connection when supported, and backs off after failures.
  TLS negotiation has a 15-second budget; the control task's backend lease remains
  independent. The initial connection can be slow while reused requests are faster.
- Optional PowerBoost input detection remains available. Battery/source
  status is diagnostic only; the V1 backend currently has no battery field.

## Builds

From the Firmware directory, using the installed PlatformIO executable:

```powershell
pio run -e esp32dev -e esp32dev_bench
```

The ESP32 platform, PZEM, and ArduinoJson versions are pinned to the installed,
tested versions. Existing `include/secrets.h` and `include/railway_cert.h` are used
in the VS Code project; keep secrets out of version control.

`esp32dev_bench` runs the controller tests with simulated output/storage, disables
Wi-Fi entirely, forces real output ON disabled, and gives each in-memory server
request a 4-second delay. Actual scheduled PZEM reads, queues, payload creation,
response parsing, serial commands, and optional fault diagnostics still run.
This build must not be mistaken for the production-connected build.

Serial monitor: 9600 baud, newline terminated commands:

| Command | Result |
| --- | --- |
| STATUS / TIMING | GPIO command, UNKNOWN physical state, sensor/source/fault, heap, counters |
| READ | Last scheduled valid measurement, without an extra UART transaction |
| OFF | Command OFF immediately |
| ON | Apply the same safety gates as remote ON; supplied builds reject it |
| RESET | Clear a recovered fault while OFF; never energizes the output |

## Repeatable software checks

`test/reliability_test.cpp` directly exercises the policy used by the firmware.
It tests finite/range validation, UTC dates, rollover, startup, shutdown and recovery,
reboot sequences, duplicate delivery, journal exhaustion, storage failures before
and after actuation, GPIO mismatch, and 75 seconds without network progress.

`test/protocol_test.cpp` directly exercises the firmware's shared V1 payload builder
and response validation. Its stdout is JSON fixture data. Compile with a native
C++11 compiler, `-Iinclude`, and the installed ArduinoJson `src` include directory.

`test/backend_contract_test.cjs <Backend-directory> <fixtures.json>` sends those
exact firmware-generated packets to the existing backend's temporary local
PostgreSQL harness. It does not connect to Railway.

## Hardware acceptance still required

Passing builds/software tests does not certify the electrical controller.
The following need a suitable supervised fixture and recorded results:

1. Confirm GPIO25 is LOW during boot, reset, upload, watchdog reset, and brownout,
   including the time before software executes. Check the external pull-down/driver.
2. Verify actual PZEM readings against an independent reference for voltage, current,
   power, accumulated kWh, frequency, and power factor. Test a true zero-load state.
3. Confirm sampling intervals and heap stability under real Wi-Fi/TLS load and during
   an extended soak. Observe upload intervals separately from sample intervals.
4. Disconnect the meter and network separately while ON on an isolated fixture;
   verify electrical shutdown, latch behavior, and the absence of automatic restart.
5. Test backend outage, rejected credentials, malformed replies, and expired commands
   against a local service before live use. Check duplicates and reboot recovery.
6. Verify the configured 3.3 V power-sense input with
   actual external/battery transitions. Battery runtime, charging, protection,
   brownout immunity, and enclosure separation require physical inspection/testing.

The supplied PZEM library is pinned to v1.1.2 and has its own internal caching/timing
behavior; rollover and long-running hardware acquisition need soak verification.
An in-flight telemetry response or historical APPLIED acknowledgment can describe
an earlier commanded state. Treat backend status as reported state with age, never
as verified contactor position. Backend duplicate-sequence handling is not a
transactional exactly-once delivery guarantee; the firmware does not promise
lossless telemetry during outages.

LCD support and build profiles were removed at the user's request. PZEM hardware measurement work is deferred.

## Optional SSD1306 OLEDs (V4, November 29, 2026)

Three independent I2C pin pairs support identical-address 128x64 screens:
21/22 (measurements), 18/19 (controller), 32/33 (connection). See OLED_WIRING.md.
A separate idle-priority task on core 1 owns I2C port 0 and the display buffers;
the control task only overwrites a one-entry copied-status queue once per second.
The OLED task never reads mutable controller state or owns output/PZEM/NVS.
No display operation runs in the control loop. Per-transaction I2C timeout is
10 ms, and disconnected displays are optional. Snapshots older than five seconds
are not presented as current state. This does not prove physical screen output
or eliminate the need for an external default-OFF circuit. Set
`BREAKER_ENABLE_OLED=0` to disable all display activity.
