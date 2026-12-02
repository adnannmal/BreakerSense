# BreakerSense
Senior Design Project

By: Adnan Malik, Darren Peng, James McCormack

## ESP32 onboarding

The dashboard guides device registration, local firmware configuration, connection
verification, and software-only circuit channel assignment. See
[Firmware/README.md](Firmware/README.md) for the upload and safety instructions.

## Remote breaker control

The authenticated `POST /api/breakers/:breaker_id/commands` endpoint queues a
breaker-scoped ON/OFF request and returns its command ID, status, and server-provided
`expires_at`. `GET /api/breakers/:breaker_id/commands` refreshes command history;
`GET /api/commands/:command_id` reads an individual owner-scoped status. The legacy
`POST /api/devices/:device_id/command` route targets that controller's channel-1
breaker and uses the same queue. Legacy firmware polls `/readings/command`; V1
firmware polls `/api/device/v1/commands/poll` and acknowledges with
`/api/device/v1/commands/:command_id/ack`.

The backend refuses ON requests when the controller is offline, the selected
breaker reading is stale, the meter reports a fault, or the breaker is tripped.
The firmware applies its own sensor, network, clock, GPIO, and latched-fault checks.
OFF remains queueable as a shutdown request.

The lifecycle distinguishes `QUEUED`, `DELIVERED`, `APPLIED`, `FAILED`, `REJECTED`,
`EXPIRED`, and `SUPERSEDED`. The default command lifetime is 30 seconds, configurable
with `COMMAND_TTL_SECONDS`; clients should use the returned `expires_at`, not assume
a fixed timeout. `APPLIED` means firmware reported its output state (or legacy
firmware reported a matching state), not that physical contactor position was
independently verified. The UI shows that distinction and disables control for
ON for unknown firmware. The explicit `esp32dev_dual_demo` profile supports channels 1 and 2, with a local 5-minute arming lease, 30-second ON cap and 5-second cooldown. Its standalone v7 build accepts a 3-second BOOT hold and release to arm. Default non-demo builds still disable ON.

The backend and firmware independently reject unsafe ON requests. The supplied
firmware builds disable remote ON by default; enabling it requires a reviewed,
supervised bench configuration. Remote control is not a safety-rated protection
system. Use appropriately rated hardware and independent electrical protection,
and have the installation validated by a qualified professional. Software control
does not replace the mechanical protective breaker or local disconnect.

Remote control is not a safety-rated protection system. Use only with appropriately
rated hardware and independent electrical protection, and have the installation
validated by a qualified professional.

## Power source status

The dashboard currently shows power source as Unknown. The checked-in ESP32 firmware's
optional PowerBoost input is diagnostic-only (local serial/OLED); it is not included in
V1 telemetry, and the backend has no source, battery-charge, or runtime fields. The UI
does not infer AC or battery from voltage or controller connectivity. Battery details
should be shown only after the hardware/backend field contract and transitions are
verified.

## Panels, breakers, and ESP32 controllers

Panels are persistent, owner-scoped groups for logical breakers. The authenticated
`GET /api/panels` response contains `panels` (each with its assigned `breakers`) and
`unassigned_breakers`. Create, rename, and delete panels with `POST /api/panels`,
`PATCH /api/panels/:panel_id`, and `DELETE /api/panels/:panel_id`. Deleting a panel
does not delete its breakers or their history; it moves those breakers to the
unassigned list. Existing breakers are intentionally left unassigned by migration
9 rather than being grouped based on controller or location names.

`POST /api/devices` registers an ESP32 controller and its channel-1 breaker. New
registrations may provide a distinct `breaker_id` and optional `panel_id`; omitting
`breaker_id` preserves the legacy channel-1 ID alias. Add further logical breakers
with `POST /api/controllers/:controller_id/breakers`, providing a unique
`breaker_id`, an unused `channel_number` from 1 through 8, and an optional `panel_id`.
Move a breaker with `PATCH /api/breakers/:breaker_id` and `panel_id` (use `null` to
unassign it). Controllers own device credentials; breakers own their panel,
telemetry, alerts, and settings. Controller/channel assignments are unique.
All panel and breaker operations are authenticated and owner-scoped.

## Breaker settings

The authenticated `GET /api/breakers/:breaker_id` and `PATCH /api/breakers/:breaker_id`
routes load and update settings for one logical breaker, including its name, location,
software-recorded rated current, and voltage/current/power warning thresholds. Numeric
values must be non-negative; send `null` to clear an optional value. Warning thresholds
are for notifications only: they do not configure firmware trip limits or change
physical protection. The dashboard does not expose firmware trip configuration or
latched-fault reset controls.

## Historical measurements

The authenticated `GET /api/breakers/:breaker_id/measurements` endpoint supports
`voltage` (V), `current` (A), `power` (W), `frequency` (Hz), `power_factor`, and
`energy_kwh` (kWh). The frontend offers 1-hour, 6-hour, 24-hour, 7-day, and custom
ranges; the API accepts at most 31 days and automatically selects regular buckets
subject to its 2,000-point limit (explicit resolutions are 10 seconds, 30 seconds,
1 minute, 5 minutes, 15 minutes, 1 hour, 6 hours, or 1 day). Instantaneous metrics
are bucket averages; empty buckets are returned as `value: null`, not zero. Historical
energy is calculated from cumulative meter-counter changes per bucket, with counter
decreases treated as meter resets. A first reading in the selected range cannot
account for energy before that reading. Sampled-power energy and cost are estimates
and exclude buckets without reported power samples; they are distinct from the
cumulative meter reading.

## Alerts and notifications

The authenticated `GET /alerts` endpoint continues to return active alerts by default.
Use `status=all` or `status=resolved` with optional `breaker_id`, `severity`, `from`,
`to`, `limit`, and `offset` query parameters for history. `GET /alerts/unread-count`
returns the account's unread count. `PUT /alerts/:id/read`, `PUT /alerts/read-all`,
and `PUT /alerts/:id/acknowledge` persist per-user actions; acknowledgment does not
resolve an electrical alert. Resolution remains driven by telemetry, and there is no
user-facing resolve endpoint.

`GET` and `PUT /alerts/preferences` persist the in-app notification preference.
Appliance-update events, live anomaly events, and email delivery are not currently
available; the dashboard labels those capabilities as unavailable rather than
simulating notifications or delivery.

## Standalone demonstration and local development

See [DEMO_STARTUP_CHECKLIST.md](DEMO_STARTUP_CHECKLIST.md) for the two-breaker startup,
physical arming, dashboard operation and shutdown sequence. The ESP32's installed
program, Wi-Fi telemetry and V1 command polling run without a computer USB cable.
The existing PowerBoost 1000C output powers the ESP32's 5V/GND input; PZEM AC and
the 24 V DC coil supply remain separate. BOOT held during reset enters the ESP32
download mode; perform the arming hold only after normal startup.

For the local dashboard, the ignored Vite demo environment proxies `/backend` to
the existing Railway backend. Run `node node_modules/vite/bin/vite.js --mode demo
--host 127.0.0.1 --port 5183 --strictPort` from `Frontend`, then open
http://127.0.0.1:5183/ and sign into the existing account. A computer is needed to
serve this local UI, but not to power or operate the ESP32; a deployed compatible UI
can be used from another networked device.

## Local full-system and ML testing

See [tests/system/README.md](tests/system/README.md) for isolated API/control/ML
testing and session-level reports. These tests use a disposable local database;
synthetic accuracy does not establish real appliance recognition accuracy.

The packaged, source-attributed public power reference catalogue is described in
[Backend/docs/PUBLIC_APPLIANCE_REFERENCES.md](Backend/docs/PUBLIC_APPLIANCE_REFERENCES.md).
Migration 10 creates and seeds it after main's alert (8) and panel (9) migrations.
The catalogue gives ambiguous power-based candidates, independently of the trained
ML label; it does not retrain or replace existing models. Raw downloads and local
database files stay ignored. Push the catalogue, licence, migration and related
source together; do not push credentials or local database directories.
