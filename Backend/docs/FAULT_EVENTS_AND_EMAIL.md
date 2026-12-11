# Fault events, control status, protection config and email — backend contract v0

Status: **PR15 merged; reliability follow-up verified locally, deployment not performed here.**
See [RELIABILITY_FOLLOWUP.txt](RELIABILITY_FOLLOWUP.txt) for migration 012 and the
fault-ordering, reset-email, verification, preference, configuration and ML fixes.
The local backend suite passes 163 tests; the software-only protection rehearsal
uses synthetic readings and fake emails, not live electrical or inbox validation.
Shapes marked *v0* are the backend's proposal. They become final only after Adnan (firmware)
and James (frontend) agree. Everything here is additive: existing V1 telemetry, ON/OFF commands,
thresholds, alerts read/ack and the legacy `/readings` path keep their shapes.

Concrete JSON examples (generated from real responses of this code by
`node scripts/generate-contract-fixtures.js`) are in [`fixtures/`](fixtures/). All values are
fictitious demo values, **not approved hardware trip settings**.

## 1. What changed (backend owner summary)

| Area | Change |
|---|---|
| Ingestion integrity | Telemetry and legacy `/readings` run in **one transaction per packet**. A failure on any channel rolls back every channel and the sequence; the device gets 500 and retries. Duplicates are detected durably (`telemetry_receipts`), not only against `last_sequence`. Breaker rows are locked (`FOR UPDATE`) so concurrent packets can't duplicate incidents. |
| Live-state ordering | Older telemetry is history only. Fault snapshots are additionally ordered against the latest fault event/status. An unordered CLEAR cannot clear a trip, matching identity/state heartbeats preserve event boot/uptime ordering, and receipt time is distinguished from a known device clock. Other clock-unknown telemetry retains receipt-order handling. |
| ML isolation | Live classification runs in a SAVEPOINT; a classifier/DB error there cannot lose the reading. Per-breaker `ml_inference` (`enabled`/`disabled`/`experimental`) removes labels (live, on-demand, alerts). Emails never contain classifier labels. |
| Warnings | Current/voltage/temperature now use the same rule as power: 3 consecutive samples to open, 5 % hysteresis to resolve (with `resolved_at`, `resolved_reason`), reopen within 300 s = same incident (`occurrence_count + 1`, no new email). |
| Fault events | `POST /api/device/v1/events` (v0). Durable, idempotent per controller+`event_id`. FAULT_TRIPPED opens a `metric = 'fault'` incident; FAULT_RESET resolves it. Manual OFF / demo timeout are history only. |
| Control status | `control_status`, `capabilities`, `warning_limits`, `protection_config` added to every breaker in `/api/breakers*` and `/api/controllers*`. |
| Protection config | Versioned desired vs applied. Refused (409) for current firmware. |
| Email | Verified recipient, preferences, persistent outbox, retrying worker, fake/Resend adapters, delivery-status API. Off unless a provider is configured. |
| ML tooling | Raw-load quality guard (rejects the fan #3 pattern); offline `scripts/ml-candidate.js` (audit, day-held-out split, validation-only Unknown calibration, single test evaluation, comparison with the current model). |
| Migration | `011_fault_events_email_outbox` and `012_fault_ordering_email_generation` (additive). |

## 2. For Adnan — firmware rules

### Telemetry (unchanged, plus optional fields)
Existing payloads are accepted as before; response shape unchanged (`duplicate`, per-channel
`STORED | STORED_OUT_OF_ORDER | STATUS_ONLY | CHANNEL_NOT_ASSIGNED`). New per-channel response
key `live_state_updated: false` appears only for out-of-order reports.

* **Duplicate identity** = `(controller_id, sequence, recorded_at)` (empty when no clock). An
  exact retry returns `duplicate: true` and stores nothing, even after a backend restart (window
  `TELEMETRY_RECEIPT_RETENTION_HOURS`, default 168). The same sequence with a *different*
  `recorded_at` is stored as new (covers a sequence-journal reset). A reset with no clock would
  be treated as duplicates until sequences pass the old values — tell me if that can happen.
* **500 means nothing was stored** — retry the same packet.
* Optional per-channel fault status (only send what the firmware really knows):
  `fault_state` (`CLEAR`|`TRIPPED`), `fault_code` (required when TRIPPED), `fault_latched`,
  `fault_event_id`, `protection_config_version` (the version **applied**; ignored unless the
  firmware profile is registered as reporting it). Absent = unknown, previous status kept.
  See `fixtures/telemetry-with-fault-status-request.json`.

### Events — `POST /api/device/v1/events` (v0)
Same `X-API-Key` + `controller_id` auth. Body `{ controller_id, events: [1..20] }`. Example:
`fixtures/events-request.json`.

| field | rule |
|---|---|
| `event_id` | 1–64 of `A-Z a-z 0-9 _ . : -`, **stable across retries**, unique per controller forever (e.g. `<controller>-<boot_id>-<counter>`) |
| `channel_index` | 1–8; mapped to the breaker server-side |
| `event_type` | `FAULT_TRIPPED`, `FAULT_RESET`, `OUTPUT_CHANGED` (needs `output_cause`: `REMOTE_COMMAND`/`LOCAL_BUTTON`/`BOOT_DEFAULT`/`DISARMED`/`OTHER`), `DEMO_TIMEOUT_OFF`, `PROTECTION_CONFIG_APPLIED`, `PROTECTION_CONFIG_REJECTED` (both need `protection_config_version`) |
| `fault_code` | `OVER_CURRENT`, `OVER_VOLTAGE`, `UNDER_VOLTAGE`, `OVER_POWER`, `OVER_TEMPERATURE`, `SENSOR_FAILURE`, `OTHER` (required for FAULT_TRIPPED) |
| `occurred_at` | ISO UTC, or `null` when the clock is unknown → then `boot_id` **and** `uptime_ms` are required. Never fill it from anything but the controller clock. |
| `measured`, `limit` | objects with `current_a` (0–200), `voltage_v` (0–400), `power_w` (0–50000), `temperature_c` (−40–150); no other keys |
| `reported_output_state`, `latched`, `protection_config_version`, `command_id`, `reason` | optional |

Per-event `result` (HTTP 200, only after commit — see `fixtures/events-response.json`,
`events-duplicate-and-conflict-response.json`):

* `ACCEPTED` / `DUPLICATE` → stored; **drop it from the journal**.
* `CONFLICT` → that `event_id` already exists with different contents; the original is kept.
  Drop it and log (it means an ID was reused — a firmware bug).
* `INVALID` → will never be accepted; drop and log.
* HTTP 400 → the whole batch envelope is bad (empty, >20, same id twice). HTTP 5xx / timeout →
  **keep everything and resend the same IDs**.
* The one-element overwritten snapshot queue is not an event journal: events need their own
  retained queue until acknowledged.

`status_effect` explains what the event did to live status: `APPLIED`, `STALE` (provably older
than the applied status — history only), `UNORDERED` (different boot and clock unknown — history
only), `HISTORY_ONLY` (output/timeout events), `CHANNEL_NOT_ASSIGNED`.
Ordering: same `boot_id` → `uptime_ms`; otherwise both `occurred_at` known → time; otherwise
undetermined. Uptime is never compared across boots.

### Protection configuration
Delivered only to a firmware profile registered as `protection_config_remote` (none today) as an
extra `protection_configs: [{channel_index, version, settings}]` key in the command-poll
response; legacy firmware sees no new key. The controller answers with a
`PROTECTION_CONFIG_APPLIED` / `_REJECTED` event for **that exact version**. Settings keys (v0):
`current_a_max`, `voltage_v_max`, `voltage_v_min`, `power_w_max`, `trip_delay_ms`.

### Capabilities are server-side
`services/controlStatus.js` holds the registry. `pzem-v1-dual-demo-6/7/8` = legacy demo
(remote ON/OFF with local arming; no fault telemetry/events contract, no remote protection
config, no remote reset). Any other version string is `unverified` and gets nothing. A new
protection-capable profile is added there **only after we verify it on hardware**; with
`requires_protection_state_for_on` ON then also needs a fresh unlatched `fault_state: CLEAR`
and the newest requested protection version applied. There is **no remote reset or remote
arming endpoint**.

## 3. For James — frontend notes

Fixtures: `breaker-legacy-demo-response.json`, `breaker-tripped-response.json`,
`breaker-events-response.json`, `alerts-fault-response.json`,
`command-on-refused-tripped-response.json`, `protection-config-*.json`,
`preferences-email-enabled-response.json`, `email-*.json`.

* `control_status.state`: `TRIPPED` > reported `ON`/`OFF` > `UNKNOWN`. `fault_status: UNKNOWN`
  and `latched: null` mean *not supported / not reported*, never "healthy". Show TRIPPED even
  though `reported_contactor_state` is `OFF` and `physical_feedback_state` is `UNKNOWN` — they
  answer different questions.
* `capabilities.*` drive what to offer. For the current demo firmware: protection settings are
  **read-only/unsupported** (`protection_config.remote_configuration_supported: false`); no reset
  button. Keep your existing firmware-version gate for the ON workflow; the backend now also
  refuses ON with `BREAKER_TRIPPED` when a latched fault is reported.
* `thresholds` (unchanged) = `warning_limits` = dashboard/email warnings, not trip limits.
* Alerts now include `alert_kind` (`WARNING`|`FAULT`, null on old rows = WARNING), `fault_code`,
  `unit`, `occurred_at`, `resolved_at`, `resolved_reason`, `protection_config_version`.
  Fault incidents use `metric: "fault"`. Read/ack unchanged; acknowledging never clears a fault.
* `PATCH /api/breakers/:id` accepts `ml_inference` (`enabled`|`disabled`|`experimental`) and
  `measurement_scope` (`appliance_outlet`|`transformer_assembly_ac_input`|`whole_circuit`|
  `bench_test_load`|null). ML endpoints return `status: "NOT_CONFIGURED"` for non-enabled breakers.
* New: `GET /api/breakers/:id/events?limit&type`, `GET|PUT /api/breakers/:id/protection-config`.
* Email (all under `/alerts`, legacy `{error, code}` errors):
  `GET/PUT /preferences` (`in_app_enabled`, `email_enabled`, `email_recovery_enabled`),
  `PUT /preferences/email {address}` → 202 + code emailed (email switched off until verified),
  `POST /preferences/email/verify {code}`, `POST /preferences/email/resend` (60 s throttle),
  `DELETE /preferences/email`, `POST /preferences/email/test` → 202 `QUEUED`,
  `GET /email-deliveries`. Show the states separately: provider configured
  (`email_status.provider_configured`) → recipient verified → enabled → per message `PENDING`
  (queued) → `SENT` (= provider accepted; **inbox receipt is not observable**) / `FAILED` /
  `CANCELLED` (`cancelled_reason`). `email_enabled: true` without a provider → 400
  `EMAIL_NOT_CONFIGURED`; without a verified recipient → 409 `EMAIL_NOT_VERIFIED`.

## 4. Email policy

* Sent: one **warning opened** email per incident; one **warning cleared** email, held for the
  cooldown (300 s) and cancelled if the warning reopens; one **TRIPPED** email per trip event
  (marked "delayed report" when received > `EVENT_DELAY_THRESHOLD_SECONDS` late, and noting
  STALE/UNORDERED history); one **fault reset** email. Verification and test emails.
* Not sent: every sample, reopen-within-cooldown, manual OFF, demo 30 s timeout, device offline,
  telemetry-only CLEAR (that resolves the incident silently; the firmware's FAULT_RESET event
  carries the notification).
* Queued mail: email disabled → `CANCELLED EMAIL_DISABLED`; recipient changed/removed →
  `RECIPIENT_CHANGED`; incident resolved before the opening email is sent → still sent with
  "Status when this email was sent: resolved at …"; unsent after `EMAIL_MAX_AGE_HOURS` → `EXPIRED_UNSENT`.
* Delivery is **at-least-once**: after an ambiguous network failure or a worker crash mid-send the
  row is retried with the same `delivery_key`. Providers supporting idempotency use that key;
  EmailJS receives it only as a trace reference. Exactly-once inbox delivery is not promised.
* Bodies: location (panel/breaker/controller/channel), reason, value + unit, limit + unit and
  protection version recorded at occurrence, occurred/received times, reported output and latch.
  Never classifier labels; never a claim about physical contact position.

## 5. Running locally with fake mail

```
cd Backend
npm install
node scripts/local-fake-mail.js
```
In-memory Postgres (PGlite), real backend code, `EMAIL_PROVIDER=fake`: every email (including
verification codes) is printed to that console and nothing is sent. Data is discarded on exit.
Tests: `npm test` (all suites use PGlite and the fake sender; no test can send real mail —
without `EMAIL_PROVIDER` the server sends nothing).

## 6. Environment variable names (values only in the server environment)

`EMAIL_PROVIDER` (`disabled` default | `fake` | `emailjs` | `resend`), `EMAIL_FROM`, `RESEND_API_KEY`,
`EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY` (required by this adapter),
`EMAIL_WORKER_DISABLED`, `EMAIL_WORKER_POLL_MS`, `EMAIL_WORKER_BATCH`,
`EMAIL_WORKER_LEASE_SECONDS`, `EMAIL_SEND_TIMEOUT_MS`, `EMAIL_RETRY_BASE_SECONDS`,
`EMAIL_RETRY_MAX_SECONDS`, `EMAIL_MAX_AGE_HOURS`, `EMAIL_FAKE_LOG` (local only),
`RATE_LIMIT_EMAIL_MAX`, `RATE_LIMIT_EMAIL_VERIFY_MAX`, `ALERT_MIN_SAMPLES`, `ALERT_HYSTERESIS`,
`ALERT_COOLDOWN_SECONDS`, `EVENT_DELAY_THRESHOLD_SECONDS`, `TELEMETRY_RECEIPT_RETENTION_HOURS`.
See `Backend/.env.example`.

EmailJS setup and its server-side account permission, template and pacing requirements
are in `EMAILJS_SETUP.txt`. `SENT` still means provider acceptance. EmailJS returns no
message ID and offers no documented idempotency guarantee on its send endpoint;
the outbox delivery key is included as a trace reference only.

## 7. Migration and compatibility

* `011_fault_events_email_outbox` adds tables `telemetry_receipts`, `device_events`,
  `protection_configs`, `email_outbox`, nullable columns on `breakers`, `alerts`,
  `notification_preferences`, and a unique partial index for one open fault incident per breaker.
  It rewrites no existing row; 008/009/010 are untouched.
* Behaviour change: current/voltage/temperature warnings now need 3 consecutive samples (was 1).
  Two existing tests were updated for that.
* Legacy `/readings`, channel-1 aliases, V1 telemetry/command shapes, thresholds PATCH shape and
  alert read/ack semantics are unchanged. All 120 pre-existing tests pass; three were edited (two for the 3-sample rule, the migration test for version 11).

## 8. Appliance identification (ML)

* Production model untouched; nothing retrains or promotes automatically. `POST /api/ml/train`
  behaves as before except that sessions failing the new raw-load guard
  (`INSUFFICIENT_LOAD_SAMPLES`) are skipped when it is next run.
* Offline candidate: export the dataset (`GET /api/ml/dataset/export`, keep it out of Git), then
  `node scripts/ml-candidate.js export.json --manifest=manifest.json --current-model=current.json --open-set=purifier`.
  Writes `.local-data/ml-candidate/{candidate-report,candidate-artifact,quarantine}.json`.
  It quarantines (never deletes) failed/simulated/disagreeing sessions, splits by whole session
  and by capture day, chooses Unknown settings on validation only, evaluates once on the untouched
  test day, and evaluates the current model on the same sessions, flagging leakage.
* Not yet done (needs Adnan + authorization): fresh independent recordings (5–10 per class/state,
  another day/breaker held out, unseen appliances), the actual re-audit of the 30 archived
  recordings, any dataset quarantine in the database, and any promotion.

## 9. Evidence, open dependencies and risks

Tested (local PGlite + fake sender; `npm test` → 152+ passing): rollback after mid-packet
failure, durable/concurrent duplicates, out-of-order state and incidents, warning anti-flap,
ML failure isolation, both-channel ownership, invalid/oversized events, clock-unknown events,
duplicate/conflicting IDs, stale/unordered/delayed events, TRIPPED vs warning vs manual OFF vs
timeout, no remote reset, desired vs applied config, legacy ON unchanged, recipient verification
and isolation, dedup, recovery hold/cancel, retries/timeout/permanent failure/lease recovery,
outage isolation, queued-mail cancellation, Resend adapter mapping (mocked HTTP).

**Not established** (no evidence yet): real email delivery to any inbox; Resend (or any provider)
against a live account; firmware electrical trips or event sending (firmware not written);
physical contact position; fresh ML accuracy; Lionel fixture readiness; PowerBoost/battery continuity.

Missing decisions / dependencies:
1. Approved email provider + account, permitted From address (and domain DNS verification if the
   provider needs it), API key in Railway variables. The Resend adapter is a placeholder choice.
2. A recipient mailbox whose owner completes verification, for an authorized inbox test.
3. Adnan: agreement on event/telemetry fields above, firmware event journal, the trip/latch
   policy and reset method, and the profile string to register once verified.
4. James: agreement on the new response fields and UI states.

Risks: PGlite multiplexes connections, so lock-wait behaviour was exercised only as
serialization (real Postgres waits instead of the occasional retried 5xx seen in the harness —
rehearse once against a disposable real Postgres); in-memory rate limits are per instance;
`.env.example` previously contained what looks like a real Railway database password (now
replaced; **it is still in Git history — consider rotating it**).

## 10. Rollout / rollback plan (each step needs explicit authorization)

1. Review this branch; run `npm test`; optionally rehearse with `scripts/local-fake-mail.js` and
   the frontend pointed at it.
2. Back up the Railway database (snapshot) before deploying.
3. Deploy backend with `EMAIL_PROVIDER` **unset** (email unavailable). Migration 011 runs on
   start. Verify `/health`, demo firmware telemetry `STORED`, ON/OFF still work on both channels.
4. Configure provider variables; restart; verify `email_status.provider_configured`; verify one
   recipient; send a test email; confirm **actual inbox receipt** separately from `SENT`.
5. Enable email for the demo account; trigger a low software warning on a safe rated load.
6. Firmware/frontend integration of v0 events after agreement.

Rollback: redeploy the previous commit. Migration 011 is additive, so the old code runs against
the migrated schema (new tables/columns are ignored). Set `EMAIL_PROVIDER=disabled` (or
`EMAIL_WORKER_DISABLED=true`) to stop mail immediately without a redeploy of code. Do not drop
the new tables during rollback; they hold event history and the delivery audit trail.
