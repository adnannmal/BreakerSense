# BreakerSense

BreakerSense is a senior design project that measures circuit energy use, identifies recorded appliance patterns, and controls two contactor outputs through an ESP32 and a web dashboard.

**Project team:** Adnan Malik, Darren Peng, and James McCormack.

This is the consolidated project guide for setup, architecture, hardware interfaces, control behavior, machine learning, notifications, testing, and deployment.

## Current revision

The production ESP32 and Railway backend were updated to **public v12 on December 11, 2026**. The exact public profile is active, migration 14 is applied, and the updated EmailJS template has been verified in the recipient's Inbox. The refreshed frontend remains under **local review** and has not been deployed; its source and these production updates are prepared on the review branch for GitHub.

| PlatformIO target | Reported firmware | Behavior and status |
| --- | --- | --- |
| `esp32dev_remote_control_local` | `pzem-v1-remote-12-local` | Local review: automatic readiness, continuous ON, password-authorized recovery, remotely applied limits, simplified OLEDs. Requires private local TLS configuration. |
| `esp32dev_remote_control` | `pzem-v1-remote-12` | Installed public image and active backend support: automatic readiness, continuous ON, password-authorized recovery, and acknowledged remote limits. |
| `esp32dev_dual_protection` | `pzem-v1-dual-protect-11` | Retained compatibility profile: BOOT arming/reset, 30-second ON cap, five-minute arming lease, fixed local limits. Still the default build; select the public v12 target explicitly. |
| `esp32dev` | `pzem-v1-reliable-4` | Measurement/reliability baseline; remote ON disabled. |

Other bench, parked-channel, two-meter, dual-demo, and fault-reporting targets remain for compatibility and regression tests. Select a target explicitly: uploading the default environment does not enable v12 behavior.

## Architecture

```mermaid
flowchart LR
    Browser[Browser / phone] --> UI[React dashboard]
    UI -->|Account JWT over HTTPS| API[Express API]
    ESP[ESP32: two meters and outputs] -->|Device key over HTTPS: telemetry, polling, events| API
    ESP --> OLED[Three OLED displays]
    API --> DB[(PostgreSQL)]
    API --> ML[JavaScript features and kNN]
    ML --> DB
    DB --> Worker[Email outbox worker]
    Worker --> Email[EmailJS / configured provider]
```

The ESP32 initiates connections and polls commands; it does not expose an inbound control server. Hardware sampling and output control run separately from network requests, so a slow HTTPS request does not block the control loop.

**ML runs inside the backend.** It needs no separate ML container, external model API, or separate ML database. The configured PostgreSQL service stores accounts, equipment, telemetry, recordings, models, and predictions. Isolated tests use PGlite, a local PostgreSQL engine, through its PostgreSQL wire protocol.

### Equipment and scaling

- **Panel:** a named group such as a home panel or demonstration fixture.
- **BreakerSense device:** one ESP32, its credentials, and connected hardware.
- **Circuit:** one measured/controlled channel. Internal API/database names retain `breaker` and `controller` for compatibility.

The guided Settings flow creates/selects a panel and adds a device with one or two circuits in one transaction. A second circuit can be added to an existing device. Current hardware and firmware implement **two physical channels per ESP32**. Older APIs accepting logical channels 1–8 do not add physical meters or outputs. Scale this design by adding more two-channel devices; more channels on one ESP32 require hardware, firmware, pin allocation, and qualification changes.

## Dashboard

| Page | Purpose |
| --- | --- |
| Overview | Circuit state, ON/OFF, current usage, appliance summary, and voltage/current/power cards linking to detail pages. |
| Measurements | Separate voltage, current, and power graphs, individual metric routes, and selectable history ranges. |
| Appliances | Identification, labeled recordings, training, and model details. |
| Activity | Commands, reported faults, and notification history. |
| Settings | Equipment, circuit names, actual trip limits, warning thresholds, password-protected recovery, and notification preferences. |
| Account | Signed-in account information and appearance preferences. |

Light, Dark, and System modes share the navy/teal design, including sign-in and account creation. Theme preference persists in the browser; login tokens use session storage.

Missing history remains a gap, not zero consumption. Instantaneous measurements are bucket averages; historical energy uses meter-counter changes rather than adding cumulative values. The API also supports frequency, power factor, and energy, accepts ranges up to 31 days, and limits returned buckets. Raw history retention defaults to seven days, so older requested periods may contain gaps.

## Hardware

The fixture uses an ESP32 development board, two PZEM-004T v3 meters, two contactor driver outputs, three SSD1306 OLEDs, a regulated 5 V supply, a separate 24 V contactor-coil supply, and a PowerBoost 1000C with a single-cell rechargeable battery.

BreakerSense is a prototype monitor/controller. It does not replace appropriately rated protective breakers, fuses, enclosures, or an independent disconnect. GPIO readback is not independent contact-position feedback: this fixture has no auxiliary-contact sensing.

| Function | ESP32 pins/interface |
| --- | --- |
| Channel 1 meter | UART2 RX 16, TX 17 |
| Channel 2 meter | UART1 RX 26, TX 27 |
| Channel 1 driver | GPIO 25 |
| Channel 2 driver | GPIO 23 |
| BOOT button | GPIO 0 |
| Circuit 1 OLED | SDA 21, SCL 22 |
| Circuit 2 OLED | SDA 18, SCL 19 |
| Connection OLED | SDA 32, SCL 33 |
| Battery divider | GPIO 34 |

The 128×64 SSD1306 displays use separate SDA/SCL pairs, selected sequentially by the display worker; addresses `0x3c` and `0x3d` are probed. They are monochrome; the web interface provides colored connection indicators. Missing displays do not stop control. In v12, circuit screens show name and watts; the third shows Wi-Fi and estimated battery charge. Missing/stale readings appear unavailable.

### Power and battery

An isolated regulated AC/DC supply provides 5 V. The PowerBoost supplies the ESP32 5 V/GND input from its external input or battery. The separate 24 V supply drives contactor coils through appropriate drivers; GPIOs supply control signals.

Battery indication measures **PowerBoost BAT**, through equal 10 kΩ resistors so GPIO 34 sees BAT/2, rather than the regulated 5 V output. Firmware averages ADC samples and uses a generic voltage-to-percentage curve for a single Li-ion/LiPo cell with a 4.2 V charge voltage.

Percentage is approximate and affected by charging, load, temperature, and cell characteristics. It is not a fuel gauge, runtime prediction, charging detector, or reliable physical-presence detector. Read mAh capacity from the installed cell label; no capacity is configured in software. The demonstration assumes the battery is connected.

### Demonstration loads

| Circuit | Load and measurement scope |
| --- | --- |
| Lighting / channel 1 | 60 W lamp or phone charger, one at a time; appliance-outlet inference enabled. The phone must actively charge. |
| Lionel / channel 2 | Lionel transformer feeding a 24 V, 50 W bulb; PZEM measures the transformer's **120 V input**, not variable output voltage. Appliance inference disabled for this assembly. |

Keep Lionel at 0 when idle. Settings names propagate to the OLEDs. Limits must suit the complete fixture, including transformer losses.

## Control and fault handling

### v12 sequence

1. Both outputs start OFF. Connecting to the internet does not switch a load ON.
2. Controls become ready automatically once Wi-Fi, clock, server, sensor, storage, fault state, and applied settings are healthy. No BOOT arming hold is required.
3. An authenticated ON command switches the selected channel ON. It stays ON until manual OFF or a protection/control condition stops it. The previous 30-second cap and five-minute arming lease do not apply to v12.
4. OFF remains requestable. A stopped channel has a five-second OFF cooldown before another ON.
5. A fault switches the output OFF and persists its latch in ESP32 nonvolatile storage. Restart/reconnection does not silently clear it.
6. In Settings, enter the signed-in account's **existing password** to reset a resolved fault or enable paused controls. The backend validates it and sends an expiring request bound to the current boot and specific fault. Passwords never enter device commands or their database records.
7. Recovery leaves the load OFF. A separate ON command is required.

BOOT remains a local way to pause controls; pause state persists and requires password-authorized enablement. Recovery is refused while readings remain outside the reset band, a meter is unavailable, output is ON, settings are unconfirmed, or required storage/health checks fail.

An independent two-second output-control watchdog is renewed about every 500 ms. Firmware sensor freshness expires after 6.5 seconds and server communication after 15 seconds. These are separate from the backend's default 30-second online/stale display windows.

### Actual trip settings versus warnings

| Setting | Effect |
| --- | --- |
| Electrical protection | Installed and evaluated locally on ESP32: maximum current, minimum/maximum voltage, maximum power, trip delay. |
| Warning thresholds | In-app/email warnings; do not change ESP32 trip limits. |

Protection changes move from `PENDING` to `DELIVERED`, then `APPLIED` only after firmware installs/verifies nonvolatile settings and reports a durable acknowledgment for that version. Installation requires output OFF. Pending, rejected, or mismatched settings block v12 ON.

Fixture defaults are **75 W channel 1**, **12 W channel 2**, and **3,000 ms trip delay**, with other electrical limits unset. These are demonstration limits, not general household ratings. A configuration requires at least one electrical limit; omitted optional limits are disabled in that configuration.

### Commands and events

Command states: `QUEUED`, `DELIVERED`, `APPLIED`, `FAILED`, `REJECTED`, `EXPIRED`, `SUPERSEDED`. Default delivery lifetime is 30 seconds; use returned `expires_at`. Delivery expiry is different from runtime ON duration. `APPLIED` confirms firmware-reported output state, not physical contact movement.

Owner scoping, device authentication, expiry, boot/configuration binding, idempotency, and persistent duplicate detection prevent acknowledgment retries from repeating an actuation. Durable events retain device time, boot, uptime, receipt time, and delayed delivery. Identical duplicates do not create another incident; conflicting IDs are rejected. Old/unorderable messages cannot silently erase newer latches. Matching snapshots after clock synchronization anchor faults first reported before NTP, allowing a later reset to be ordered while preserving stale-message guards.

## Repository

```text
Backend/
  migrations/       Transactional PostgreSQL schema changes
  routes/           Accounts, equipment, telemetry, controls, alerts, ML
  services/         Commands, faults, settings, battery, email outbox
  ml/               Features, kNN, evaluation, live predictions
  data/             Reference catalog, selection metadata, attribution
  scripts/          Recording, evaluation, import, local simulation
  test/             Unit and isolated integration tests
  test-support/     Local PostgreSQL/API harness
  docs/             Reviewed EmailJS HTML template
Frontend/
  src/              React pages, components, styles, API client
  public/brand/     BreakerSense assets
Firmware/
  src/              Control, network, Wi-Fi, OLED implementation
  include/          Policies, protocols, journals, configuration examples
  test/             Native and backend contract tests
tests/system/       Full audit, simulators, recording tools
```

Dependencies, builds, local databases, generated reports, private firmware headers, and environment files are ignored. Tests, diagnostic source, lockfiles, and required data notices remain for maintenance and validation.

## Local setup

### Prerequisites

Node compatible with Vite 8 (`^20.19.0` or `>=22.12.0`), npm, and PostgreSQL for the normal server. This revision was checked with Node 22.16 and 24.24. Firmware needs Python 3/PlatformIO; platform `espressif32@6.12.0` and libraries are pinned in `Firmware/platformio.ini`. Native policy tests optionally use a C++ compiler such as Zig.

### Backend

From `Backend`:

```powershell
npm ci
Copy-Item .env.example .env
```

Edit the ignored `.env`:

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5432/breakersense
JWT_SECRET=replace-with-a-random-secret-at-least-32-characters
PORT=4000
CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173
EMAIL_PROVIDER=disabled
```

```powershell
npm start
```

Migrations run at startup; this revision includes migration 14 for remote control and device/panel relationships. Use a local database for rehearsal. `/health` is basic process health, not a full dependency/meter check. Database SSL is selected from the hostname and may be overridden with `PGSSL`; review deployment TLS requirements separately from ESP32 HTTPS verification.

### Frontend

In another terminal, from `Frontend`:

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

The example sets `VITE_API_URL=http://127.0.0.1:4000`. Open Vite's printed address and match the browser origin in backend `CORS_ORIGIN`. Restart/rebuild after environment changes. `VITE_*` values are public browser configuration; never put secrets there.

`npm run build` creates static assets and `npm run preview` serves a local production preview. Hosting must return `index.html` for SPA routes such as `/settings` and `/measurements/power`.

The private physical-device review instance on the development PC uses frontend **5185**, isolated API **4005**, and device TLS gateway **8444**. Its launcher, account, keys, certificates, persistent local database, and recorded model are outside Git. These ports/configuration are not fresh-clone defaults or a public deployment.

### Add equipment and configure ESP32

Create/sign in to an account and use Settings to add/select a panel, device, and circuits. Save the one-time device key or downloaded firmware header when shown. The backend retains only a hash; lost keys require rotation. Wi-Fi credentials stay in the browser/downloaded file rather than being saved as server-side Wi-Fi passwords.

Copy `Firmware/include/secrets.example.h` to ignored `secrets.h`. Fill in the intended device ID/key and primary/backup Wi-Fi. Firmware tries home/primary for about 20 seconds, then backup/hotspot for about 20 seconds, repeating. Use an ESP32-compatible 2.4 GHz hotspot.

For local firmware, copy `local_runtime.example.h` to ignored `local_runtime.h`, set the TLS gateway's LAN endpoint, and install its issuing root CA's public PEM certificate. Its certificate SAN must match the endpoint address. Never embed a private key. Normal `npm start` on port 4000 does not create a device TLS gateway.

From `Firmware`:

```powershell
pio run -e esp32dev
pio run -e esp32dev_dual_protection
pio run -e esp32dev_remote_control_local
```

The baseline build installs ArduinoJson headers used by native tests. The private qualification server registers the exact local v12 profile through server-side `registerVerifiedProfile` and `REMOTE_DUAL_CONTROL`. There is no HTTP capability-grant endpoint. Reported firmware strings cannot grant their own permissions; normal startup intentionally blocks unqualified profiles.

With fixture AC and the separate coil supply confirmed OFF, select the device's actual port for upload:

```powershell
pio run -e esp32dev_remote_control_local -t upload --upload-port COM3
pio device monitor --port COM3 --baud 9600
```

Other serial monitors may hold the port open. Public firmware uses `esp32dev_remote_control`, the configured Railway endpoint, and `railway_cert.h`. It requires production pairing credentials and intentional activation of its exact public profile. Local keys/endpoints must not be shipped in the public image.

## Machine learning

Labeled recordings produce power/current/apparent-power changes, power factor, steady-state variation, and a sampled startup ratio. The scaled k-nearest-neighbors classifier returns **Unknown** for distant or ambiguous examples. Exact vector/scaling definitions are in `Backend/ml/features.js` and `classifier.js`, and model parameters are stored with their version.

Sampling is about three seconds; startup ratio is not a millisecond inrush measurement. Baseline subtraction assumes one appliance changes at a time. Confidence is weighted neighbor agreement, not a calibrated probability or accuracy score.

In Appliances, record an OFF baseline, turn one known load ON, collect stable samples, switch it OFF, finish, and label it. At least two usable independent sessions per label are required; five or more is the project target. Train and inspect held-out evaluation, skipped sessions, and unknown-load behavior. Test the lamp and actively charging phone separately; an idle/full phone can draw too little power for recognition.

The current private fixture has a model trained from real recordings. A fresh database has no ready model or private recordings. Train from measurements or retain the existing account database; the public reference catalog does not replace measured examples.

The CLI authenticates using `BREAKERSENSE_TOKEN`, or `BREAKERSENSE_EMAIL`/`BREAKERSENSE_PASSWORD`, with `API_URL` selecting the intended server. From `Backend`, after supplying authentication in the environment:

```powershell
node scripts/ml.js list
node scripts/ml.js start YOUR_BREAKER_ID "lamp"
node scripts/ml.js stop SESSION_ID
node scripts/ml.js summary
node scripts/ml.js train
node scripts/ml.js model
node scripts/ml.js export appliance-dataset.json
```

Labeled recordings/models are separate from raw-history retention. Synthetic sessions are marked `is_simulated` and excluded by default. Synthetic scores verify software, not real-world accuracy. Responses distinguish absent models, disabled inference, no load, stale/insufficient data, recognized appliances, and unknown appliances.

## Email and notifications

Settings holds notification preferences. Verify a recipient with an eight-character code valid for 30 minutes before enabling notifications. Warning and recovery preferences are separate. Recipient verification is different from account password recovery.

A durable PostgreSQL outbox handles delivery identities, leases, retries, cancellation, and history. Delivery is at least once; provider acceptance does not guarantee inbox placement. Default provider is disabled; `fake` is only for local testing.

For EmailJS, configure server-side values:

```dotenv
EMAIL_PROVIDER=emailjs
EMAILJS_SERVICE_ID=your-service-id
EMAILJS_TEMPLATE_ID=your-template-id
EMAILJS_PUBLIC_KEY=your-public-key
EMAILJS_PRIVATE_KEY=your-private-key
EMAIL_WORKER_DISABLED=false
```

Select **Server-side** API access in EmailJS and use its connected service's default From address. Set template recipient/subject from `to_email`/`subject`. The body uses `message_html`, `message`, and `notification_id`; use [Backend/docs/emailjs-notification.html](Backend/docs/emailjs-notification.html). Triple-brace HTML is generated by the backend after user text has been escaped, with a plain-text fallback.

The matching email design is deployed in the backend and saved in the hosted template. A design test was opened from the recipient's Inbox and its navy/teal rendering verified on December 11, 2026. Current eight-character verification codes render in full. Authenticated `/api/email/preview/:kind` previews send no mail. Rehearse actual fault/recovery messages with the current public firmware; provider acceptance alone is not inbox proof for every delivery. Resend is also supported with an approved sender/server API key. Worker/retry options are in `Backend/.env.example`.

## API overview

Account/resource APIs use `Authorization: Bearer <JWT>` and enforce ownership. Device V1 routes use `X-API-Key` and map channels from the authenticated controller.

| Area | Main routes |
| --- | --- |
| Account | `POST /api/auth/register`, `POST /api/auth/login` |
| Panels | `GET/POST /api/panels`, `PATCH/DELETE /api/panels/:panel_id` |
| Guided setup | `POST /api/equipment/setup`, `POST /api/equipment/:device_id/circuits` |
| Devices/circuits | `/api/devices`, `/api/controllers/:controller_id`, `/api/controllers/:controller_id/breakers`, `/api/breakers/:breaker_id` |
| Measurements | `GET /api/breakers/:breaker_id/measurements` |
| Commands | `POST/GET /api/breakers/:breaker_id/commands`, `GET /api/commands/:command_id` |
| Recovery/pause | `POST /api/breakers/:breaker_id/recovery`, `POST /api/breakers/:breaker_id/pause` |
| Protection | `GET/PUT /api/breakers/:breaker_id/protection-config` |
| Event history | `GET /api/breakers/:breaker_id/events` |
| Device protocol | `POST /api/device/v1/telemetry`, `/commands/poll`, `/commands/:command_id/ack`, `/events` (all under `/api/device/v1`) |
| Notifications | `/alerts`, `/alerts/preferences`, `/alerts/preferences/email`, and its verification/resend/test routes; `/alerts/email-deliveries` |
| Email preview | `GET /api/email/preview/:kind` |
| ML | `/api/ml/sessions`, `/api/ml/sessions/:id/stop`, `/api/ml/train`, `/api/ml/model-status`, `/api/ml/models/latest`, `/api/ml/breakers/:breaker_id/current-guess`, `/api/ml/dataset/export` |

Recovery JSON: `{ "action": "RECOVER", "password": "current account password", "fault_event_id": "current fault ID" }`. Action `ENABLE` enables a clear paused circuit. Never put passwords in URLs. Recovery is separately rate limited.

Errors generally use `{ "error": { "code", "message", "details" } }`; retained legacy routes may use older shapes. Route source and contract tests define full fields and validation.

**Account password reset is not implemented.** Forgot/reset-password endpoints return 501; the interface states that rather than claiming mail was sent. This is separate from implemented password-authorized circuit recovery.

## Storage and security

PostgreSQL stores accounts, equipment, latest/history readings, battery observations, commands, durable device events, versioned protection settings, alerts, preferences/outbox, recordings, and model versions/predictions. Migrations are transactional and tracked. Back up an existing database before rollout.

Passwords use bcrypt. JWTs expire after seven days by default. Device keys are stored as SHA-256 hashes; rotation invalidates old keys. Ownership checks, validation, request-size limits, and per-route rate limits protect API operations. A wrong recovery password returns 403 without discarding a valid login session; 401 requires sign-in again.

ESP32 TLS verifies the configured CA and requires a valid clock. Nonvolatile storage preserves latches, duplicate-command results, pause state, and configuration. Keep `.env*`, `secrets.h`, `local_runtime.h`, private keys, private recordings/exports, and local databases out of Git.

Defaults include backend online/stale windows 30 seconds, command TTL 30 seconds, acknowledgment grace ten seconds, raw readings seven days, and telemetry duplicate detection 168 hours. Notification and labeled-ML lifecycles are separate. Supported overrides are in `Backend/.env.example`.

## Testing

Individual checks, from their corresponding directory:

```powershell
# Backend
npm test

# Frontend
npm test
npm run lint
npm run build
```

Full audit from the repository root:

```powershell
.\tests\system\run.ps1
```

To add native firmware suites and serial-recorder cleanup tests, build `esp32dev` once to install ArduinoJson, then provide compiler/Python paths:

```powershell
.\tests\system\run.ps1 -FirmwareCompiler 'C:\path\to\zig.exe' -RecorderPython 'C:\path\to\python.exe'
```

The runner covers backend/frontend unit/integration tests, lint/build, the actual frontend API client against an isolated backend, production-preview routing/proxy behavior, ML recording/training/export, synthetic-data exclusion, recording quality, simulated link/control cases, and native firmware/protocol contracts. Ignored results go to `tests/system/results`.

Native tests cover OFF startup, journals, duplicate/expired commands, storage failures, slow network requests, reset guards, two-channel isolation, OLEDs, battery estimates, trip policies, remote settings, and continuous-control watchdog behavior. They run on the PC without energizing hardware. Add `-Dataset PATH` to evaluate a labeled real dataset; without it this audit does not measure real-world classifier accuracy.

Software tests differ from physical qualification. This revision's local checks include USB startup/readback, applied limits, display review, automatic readiness, and OFF-only recovery. The installed public v12 image also passed OFF startup, HTTPS communication, and real-device acknowledgment of the 75 W / 12 W limits with the separate 24 V coil supply OFF. Energized trips, physical manual OFF, sustained ON beyond 30 seconds, and the final USB-free public/hotspot sequence still need rehearsal with this public image/deployment.

After both meter AC feeds were restored, both public channels reported healthy meters and enabled controls automatically, without BOOT or an ON command. Both outputs remained OFF with the separate 24 V supply OFF.

## Deployment and demo handoff

Existing frontend: `https://breakersense.up.railway.app`. Firmware public backend: `https://breaker-backend-production-bb10.up.railway.app`. The backend was released directly from the tested source snapshot; the public frontend remains on its earlier release. The redesigned Settings controls remain in the local frontend until that frontend is released.

1. Complete local frontend review, push/merge the approved source, and release the matching frontend to expose the redesigned Settings controls publicly.
2. Migration 14 and the exact `pzem-v1-remote-12` backend profile are already active. Existing database, JWT, CORS, and email-provider settings were preserved. Use an approved backup workflow before future database changes; the release retained a schema-only snapshot and copied no application rows.
3. The public v12 image is installed with the original production pairing and both saved Wi-Fi networks. For future uploads, select `esp32dev_remote_control` explicitly and confirm fixture AC/coil supply OFF first.
4. The hosted EmailJS template and the backend EmailJS worker are updated and verified. Keep one intended worker and the existing recipient preferences.
5. Rehearse ON/OFF, controlled trip, password recovery that stays OFF, separate ON, both appliance examples, updated limits, and fault/recovery emails on the public dashboard after the matching frontend release.
6. Repeat the intended USB-free arrangement on the demo hotspot, observe physical load state, and finish with both outputs OFF.

Already verified battery backup and meter hardware do not require rework for this cleanup. Account password reset is future work; existing accounts can sign in and authorize circuit recovery.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| Browser cannot reach API | `VITE_API_URL`, backend, matching CORS origin, frontend restart/rebuild. |
| Device online, controls unavailable | Exact qualified firmware, fresh meter/fault/control state, settings applied, pause state, boot identity. |
| BOOT/30-second behavior remains | Uploaded target/version; default remains v11. |
| Protection pending | Output OFF, online controller, valid limits, durable configuration ACK. |
| AC off shows unavailable readings | Expected: meters need AC independently of ESP32 USB/5 V. |
| Serial port denied | Close other monitors and select the actual port. |
| ML Unknown/no load | Scope enabled, existing model, stable samples, one changing appliance, phone actively charging. |
| Email missing | Verified recipient, preferences, worker/provider mode/keys, outbox, provider limits, spam folder. |
| Hotspot not in use | Home Wi-Fi is attempted first; a connected primary network does not test fallback. |
| OLED unavailable | Channel name sync, current connection, pins/address, meter freshness. |

## Reference data attribution

The optional power-only appliance reference catalog derives from Tracebase, pinned to revision `8e7cd45749dda8e7adef6e5eada526aa859a2193`. It is not a substitute for measured private recordings or classifier validation.

Retain [Backend/data/TRACEBASE_NOTICE.txt](Backend/data/TRACEBASE_NOTICE.txt), `appliance-reference-tracebase.json`, and `tracebase-selection.json`. The notice preserves upstream research credit, source, Open Database License 1.0, and Database Contents License 1.0 information. Raw caches and held-out local traces are excluded from Git.
