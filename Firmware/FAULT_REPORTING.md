> This document describes the v9 reporting milestone. The current default v11
> profile adds local electrical power trips; see [PUBLIC_DEMO.md](PUBLIC_DEMO.md).

# Local latches, fault events and OLED status

The opt-in `esp32dev_dual_fault` environment builds `pzem-v1-dual-fault-9`.
The existing default and dual-demo environments remain selectable. This milestone
implements persistent latches, reporting and display status. It does **not** enable
electrical threshold detection or remote protection configuration.

## Local behavior

- GPIO25 and GPIO23 start LOW. A reboot never restores an arm lease or an output.
- A local fault switches its channel OFF before saving its latch and event. The
  other channel retains its own independent controller and hardware timeout.
- Each ON first saves an active marker. A restart with that marker conservatively
  restores an `Interrupted` latch and a trip event, even if power failed during
  shutdown/persistence. The recorded recovery time is the reboot observation,
  not a fabricated pre-reboot trip time.
- OFF, DISARM and the normal 30-second timeout do not clear faults. A restored
  network, healthy meter or reboot does not clear them either.
- The existing five-minute arm lease, 30-second ON cutoff and five-second
  cooldown remain in force. GPIO readback is not contactor contact feedback.
- The separate threshold candidate uses `Controller::trip(reason, now)`;
  this fault-reporting profile itself selects no electrical limits.

## Reset and arming

When a latch exists, press BOOT, hold it for at least five seconds and release.
Use BOOT only after startup; never hold it through power-on or EN/RESET because
GPIO0 selects the ESP32 download mode at startup.
The press disarms and switches both outputs OFF. The release requests reset of
the latched channels; reset is refused until meter, clock, runtime, storage and
backend/Wi-Fi health guards are satisfied. Failed persistence keeps the latch.
A shorter hold disarms only. A button held across startup cannot reset or arm.

Serial `RESET`, `RESET1` and `RESET2` are also local-only reset requests. They
first disarm both outputs and then clear only the requested healthy latch(s).
Reset never restores the old arm lease. Use a **separate** three-second BOOT
hold/release (or `ARMDEMO`) to arm, then a fresh dashboard ON command. There is no
remote reset endpoint or serial ON bypass.

## Durable reporting

The additional NVS key `fault9` atomically stores per-channel latches, active
markers and a FIFO of sixteen unacknowledged fault/reset events. Existing
command journals and secrets retain their names and formats. Fault persistence
is separate from the network worker; the worker receives immutable copies and
never owns NVS or output GPIOs.

Events use stable IDs (boot nonce plus persisted serial and channel). Every retry
retains the same ID, occurrence clock/null, 64-bit monotonic uptime, reason,
available measured values and optional limit quantities. Missing measurements
are omitted; zero readings or protection versions are not invented. Existing
sensor/network/backend/storage/GPIO health trips use the backend's supported
fault codes (`SENSOR_FAILURE` or `OTHER`).

POST `/api/device/v1/events` uses the existing controller ID/API-key identity.
Only an exact controller/event receipt of `ACCEPTED` or `DUPLICATE` removes the
FIFO head, and that removal is persisted. HTTP 200 alone, wrong identities,
malformed replies, timeouts and server failures leave it queued. Retries back
off to thirty seconds independently of telemetry/poll retry state.

`INVALID`, `CONFLICT` and envelope HTTP 400/409 retain the rejected event and mark
the queue blocked for diagnosis. They do not silently erase evidence. Missing
endpoint HTTP 404 retries because an older backend may still be deployed. A
blocked queue or insufficient room for two potential trips prevents another ON.
Storage corruption is preserved and prevents ON; it is not automatically erased.
Reset cannot clear a latch unless its reset event can also be saved.

Fresh snapshots include per-channel `fault_state`, `fault_code` when tripped,
`fault_latched` and the latest event ID. They do not claim an applied protection
configuration or electrical protection capability.

## OLED pages

Screens 1 and 2 show their own GPIO command, latch, voltage/current/power,
short fault reason, local-reset instructions and sensor health. Sensor errors
never become zero-power measurements. Contacts remain explicitly UNKNOWN.
Screen 3 shows connection/clock state, upload/poll age, queued/blocked events,
arming/latch state and fault-store health. Stale controller snapshots are hidden.
The display task retains the same separate SDA/SCL pairs and cannot drive outputs.

## Validation and integration limits

Build locally with `pio run -e esp32dev_dual_fault`. Desktop and disposable-backend
checks are in `test/run_fault_reporting_tests.ps1`; pass a C++ compiler and, when
necessary, `-Backend` and `-ArduinoJson` paths. Existing local/dual-demo regression
suites remain applicable. Synthetic fixtures validate code contracts, not a live
electrical fault, inbox delivery or ML accuracy.

This build is not flashed as part of implementation. Before a later flash/reset,
confirm PZEM AC and the 24 V coil supply are OFF. Never downgrade to a profile
that ignores `fault9` as a means of clearing a latch.

The seven PR15 backend issues are corrected locally, including fault ordering,
telemetry-first reset notification and email-generation handling. Local tests
include a synthetic power-trip/reset rehearsal with fake emails. These fixes are
not deployed by this task; live hardware/inbox behavior remains unverified.
The new firmware version still needs coordinated backend capability registration
and James's frontend integration; it must not be advertised as supporting
electrical threshold protection or remote protection configuration yet.

The additional `esp32dev_dual_protection` candidate evaluates local electrical
limits while retaining this journal format. Its unconfigured defaults block ON;
see PROTECTION_BENCH.txt. Neither candidate consumes remote protection settings.
