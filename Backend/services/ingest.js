// Store one breaker's telemetry report (shared by legacy POST /readings and v1 telemetry).
//
// MUST be called with a client inside a transaction (services/tx.js withTransaction). The caller
// commits once for the whole packet, so a failure anywhere rolls back every channel and the
// device sees an error instead of a false "stored" acknowledgment.
//
// Rules:
// - Server time (NOW()) is the authoritative history timestamp; a device-supplied recorded_at is
//   kept separately and decides ordering of LIVE state.
// - The breaker row is locked (FOR UPDATE) so concurrent packets for one breaker are evaluated
//   one at a time (no duplicate incidents, no lost updates).
// - A report older than the last applied report (by device recorded_at) is history only: it
//   cannot replace contactor/sensor/fault state, the latest measurement, or open/resolve alerts.
//   Reports without a device timestamp are treated as current (receipt order).
// - Status-only / sensor-error reports update health + contactor state but never touch the
//   latest good measurement or history.
// - Channel 1 keeps the old `readings` table and devices.status in sync, even when its logical
//   breaker ID is distinct from the controller ID.
// - Appliance classification runs in a SAVEPOINT: a classifier failure can never lose the reading.

const { hasMeasurement } = require("../validation/readings");
const { classifyLive, liveConfig, isFresh, matchesCurrentLoad } = require("../ml/live");
const { withSavepoint } = require("./tx");
const { enqueueAlertEmail } = require("./email/outbox");
const { resolveFaultAlerts, orderAgainstStatus } = require("./deviceEvents");
const { config } = require("../config");

// Threshold (warning) metrics. All share the same anti-flapping rule; power additionally names
// the likely appliance in the in-app message.
const WARNING_METRICS = [
  { key: "current", label: "Current", unit: "A", thresholdCol: "current_threshold" },
  { key: "voltage", label: "Voltage", unit: "V", thresholdCol: "voltage_threshold" },
  { key: "temperature", label: "Temperature", unit: "°C", thresholdCol: "temperature_threshold" },
  { key: "power", label: "Power", unit: "W", thresholdCol: "power_threshold" },
];

function isChannelOne(breaker) {
  return breaker.channel_number === 1;
}

function isAlias(breaker) {
  return breaker.breaker_id === breaker.controller_id && isChannelOne(breaker);
}

const FAULT_STATES = new Set(["CLEAR", "TRIPPED"]);

async function recordReport(db, report) {
  const { values, contactorState = null, sequence = null, deviceRecordedAt = null, source, fault = null } = report;
  const measured = hasMeasurement(values);
  const sensorStatus = report.sensorStatus ?? (measured ? "online" : null);

  // Lock + reload: thresholds and ordering state must be the committed, current ones.
  const locked = await db.query(`SELECT * FROM breakers WHERE breaker_id = $1 FOR UPDATE`, [report.breaker.breaker_id]);
  const breaker = locked.rows[0];
  if (!breaker) throw new Error("breaker no longer exists");

  const lastApplied = breaker.last_report_recorded_at ? new Date(breaker.last_report_recorded_at) : null;
  const current = !deviceRecordedAt || !lastApplied || deviceRecordedAt.getTime() >= lastApplied.getTime();

  if (current) {
    const proposed = fault && FAULT_STATES.has(fault.state) ? fault : null;
    const sameIdentity = Boolean(proposed?.eventId && proposed.eventId === breaker.fault_event_id);
    const sameState = proposed && proposed.state === breaker.fault_state && proposed.latched === breaker.fault_latched &&
      (proposed.state === "CLEAR" || proposed.code === breaker.fault_code);
    const confirms = Boolean(sameState && (sameIdentity ||
      (!proposed.eventId && !deviceRecordedAt && breaker.fault_status_source)));
    // A latch first reported before NTP has no device-clock anchor. A later
    // matching snapshot proves that the same latch still existed at this known
    // time, so a subsequent reset can be ordered. Preserve event boot/uptime.
    const anchorsClock = Boolean(confirms && deviceRecordedAt &&
      breaker.fault_status_source === "telemetry" && !breaker.fault_status_clock_known);
    // Matching snapshots confirm freshness without replacing event boot/uptime
    // ordering. A contradictory snapshot cannot rewrite that same event's state.
    const faultOrder = orderAgainstStatus({
      boot_id: null, uptime_ms: null, occurred_at: deviceRecordedAt,
    }, breaker);
    const safeUnorderedSnapshot = faultOrder === "UNORDERED" && proposed &&
      (proposed.state === "TRIPPED" || (breaker.fault_state === "CLEAR" && breaker.fault_latched === false &&
        proposed.state === "CLEAR" && proposed.latched === false));
    // If the transition already happened before clock anchoring, a new bounded-
    // clock snapshot can eventually prove it is newer than the last clockless
    // receipt. Do not use this bridge for event-backed ordering or clockless data.
    const afterClocklessReceipt = faultOrder === "UNORDERED" && deviceRecordedAt &&
      breaker.fault_status_source === "telemetry" && !breaker.fault_status_clock_known &&
      breaker.fault_status_received_at && deviceRecordedAt.getTime() - config().maxClockSkewSeconds * 1000 >
        new Date(breaker.fault_status_received_at).getTime();
    const faultCurrent = proposed && !sameIdentity && !confirms && (faultOrder === "APPLIED" || safeUnorderedSnapshot || afterClocklessReceipt);
    const f = faultCurrent ? proposed : null;
    await db.query(
      `UPDATE breakers
       SET last_seen_at = NOW(),
           contactor_state = COALESCE($2::text, contactor_state),
           contactor_state_at = CASE WHEN $2::text IS NULL THEN contactor_state_at ELSE NOW() END,
           sensor_status = COALESCE($3::text, sensor_status),
           sensor_status_at = CASE WHEN $3::text IS NULL THEN sensor_status_at ELSE NOW() END,
           last_report_recorded_at = COALESCE($4::timestamptz, last_report_recorded_at),
           fault_state = CASE WHEN $5::text IS NULL THEN fault_state ELSE $5::text END,
           fault_code = CASE WHEN $5::text IS NULL THEN fault_code ELSE $6::text END,
           fault_latched = CASE WHEN $5::text IS NULL THEN fault_latched ELSE $7::boolean END,
           fault_event_id = CASE WHEN $5::text IS NULL THEN fault_event_id ELSE COALESCE($8::text, fault_event_id) END,
           fault_reset_required = CASE WHEN $5::text IS NULL THEN fault_reset_required ELSE $7::boolean END,
           fault_observed_at = CASE WHEN $12::boolean THEN $4::timestamptz WHEN $5::text IS NULL THEN fault_observed_at ELSE COALESCE($4::timestamptz, NOW()) END,
           fault_status_source = CASE WHEN $5::text IS NULL THEN fault_status_source ELSE 'telemetry' END,
            fault_status_received_at = CASE WHEN $5::text IS NOT NULL OR $10::boolean THEN NOW() ELSE fault_status_received_at END,
            fault_status_clock_known = CASE WHEN $12::boolean THEN TRUE WHEN $5::text IS NULL THEN fault_status_clock_known ELSE $11::boolean END,
           fault_status_boot_id = CASE WHEN $5::text IS NULL THEN fault_status_boot_id ELSE NULL END,
           fault_status_uptime_ms = CASE WHEN $5::text IS NULL THEN fault_status_uptime_ms ELSE NULL END,
           protection_applied_at = CASE WHEN $9::int IS NOT NULL AND $9::int IS DISTINCT FROM protection_applied_version THEN NOW() ELSE protection_applied_at END,
           protection_applied_version = COALESCE($9::int, protection_applied_version),
           updated_at = NOW()
       WHERE breaker_id = $1`,
      [breaker.breaker_id, contactorState, sensorStatus, deviceRecordedAt, f?.state ?? null,
        f?.state === "TRIPPED" ? f.code ?? null : null, f ? f.latched ?? null : null, f?.eventId ?? null,
         fault?.appliedVersion ?? null, confirms, Boolean(deviceRecordedAt), anchorsClock]
    );

    // Firmware reports its latch is clear: close any open fault incident (no email here; the
    // firmware's FAULT_RESET event carries the reset notification).
    if (f && f.state === "CLEAR" && breaker.fault_state === "TRIPPED") {
      await resolveFaultAlerts(db, breaker.breaker_id, "TELEMETRY_REPORTS_CLEAR");
    }

    if (contactorState && isChannelOne(breaker)) {
      await db.query(
        `UPDATE devices
         SET status = $1,
             requested_status = CASE WHEN requested_status = $1 THEN NULL ELSE requested_status END,
             command_expires_at = CASE WHEN requested_status = $1 THEN NULL ELSE command_expires_at END
         WHERE device_id = $2`,
        [contactorState, breaker.controller_id]
      );
    }
    // Legacy firmware has no ack endpoint: reporting the requested state counts as "applied (reported)".
    if (contactorState && source === "legacy") {
      await db.query(
        `UPDATE commands
         SET status = 'APPLIED', acknowledged_at = NOW(), reported_state = $2, ack_source = 'legacy_status_report'
         WHERE breaker_id = $1 AND action = $2 AND status IN ('QUEUED', 'DELIVERED') AND expires_at > NOW()`,
        [breaker.breaker_id, contactorState]
      );
    }
  } else {
    // Older than what is already applied: proves the controller is alive, changes nothing else.
    await db.query(`UPDATE breakers SET last_seen_at = NOW() WHERE breaker_id = $1`, [breaker.breaker_id]);
  }

  if (!measured) return { stored: false, current, sensor_status: sensorStatus, contactor_state: contactorState };

  const v = values;
  const log = await db.query(
    `INSERT INTO readings_log (device_id, breaker_id, channel_number, voltage, current, power, apparent_power,
                               temperature, power_factor, frequency, energy_kwh, sequence, device_recorded_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id, created_at`,
    [breaker.controller_id, breaker.breaker_id, breaker.channel_number, v.voltage, v.current, v.power,
      v.apparent_power, v.temperature, v.power_factor, v.frequency, v.energy_kwh, sequence, deviceRecordedAt]
  );
  const measuredAt = log.rows[0].created_at;

  let latestUpdated = false;
  if (current) {
    const latest = await db.query(
      `INSERT INTO breaker_latest (breaker_id, voltage, current, power, apparent_power, power_factor, frequency,
                                   energy_kwh, temperature, measured_at, device_recorded_at, sequence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (breaker_id) DO UPDATE SET
         voltage = EXCLUDED.voltage, current = EXCLUDED.current, power = EXCLUDED.power,
         apparent_power = EXCLUDED.apparent_power, power_factor = EXCLUDED.power_factor,
         frequency = EXCLUDED.frequency, energy_kwh = EXCLUDED.energy_kwh, temperature = EXCLUDED.temperature,
         measured_at = EXCLUDED.measured_at, device_recorded_at = EXCLUDED.device_recorded_at,
         sequence = EXCLUDED.sequence
       WHERE breaker_latest.device_recorded_at IS NULL
          OR EXCLUDED.device_recorded_at IS NULL
          OR EXCLUDED.device_recorded_at >= breaker_latest.device_recorded_at
       RETURNING breaker_id`,
      [breaker.breaker_id, v.voltage, v.current, v.power, v.apparent_power, v.power_factor, v.frequency,
        v.energy_kwh, v.temperature, measuredAt, deviceRecordedAt, sequence]
    );
    latestUpdated = latest.rows.length > 0;
  }

  let legacyRow = null;
  if (isChannelOne(breaker) && latestUpdated) {
    const r = await db.query(
      `INSERT INTO readings (device_id, voltage, current, power, temperature, apparent_power, power_factor, frequency, energy_kwh, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (device_id)
       DO UPDATE SET voltage = $2, current = $3, power = $4, temperature = $5, apparent_power = $6,
                     power_factor = $7, frequency = $8, energy_kwh = $9, updated_at = NOW()
       RETURNING *`,
      [breaker.controller_id, v.voltage, v.current, v.power, v.temperature, v.apparent_power, v.power_factor, v.frequency, v.energy_kwh]
    );
    legacyRow = r.rows[0];
  }

  const out = {
    stored: true,
    current,
    latest_updated: latestUpdated,
    reading_id: String(log.rows[0].id),
    measured_at: new Date(measuredAt).toISOString(),
    legacyRow,
    alert_transitions: [],
  };
  // Out-of-order history never opens or resolves a current incident.
  if (!latestUpdated) return out;

  // Live appliance guess (throttled, saved to ml_predictions). Isolated in a savepoint.
  let guess = null;
  if (!breaker.ml_inference || breaker.ml_inference === "enabled") {
    const ml = await withSavepoint(db, "live_ml", () => classifyLive(db, breaker, v.power));
    if (ml.ok) guess = ml.value;
    else console.error("Live appliance classification error:", ml.error.message);
  }

  for (const m of WARNING_METRICS) {
    const t = await evaluateThresholdAlert(db, breaker, m, v[m.key], m.key === "power" ? guess : null);
    if (t) out.alert_transitions.push(t);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Warning (threshold) alerts — same rule for current, voltage, temperature and power:
//   opens    when value > threshold for ALERT_MIN_SAMPLES readings in a row (default 3, ~9 s),
//            so one noisy sample or a startup surge doesn't alert
//   stays    open (one row, last_seen_at + peak value updated) while above the reset level
//   resolves when value < threshold * (1 - ALERT_HYSTERESIS)  (default 5 % below), resolved_at set
//   reopens  the SAME row (occurrence_count + 1, no new email) if it trips again within
//            ALERT_COOLDOWN_SECONDS (default 300) of resolving
// Power keeps its POWER_ALERT_* variable names (they override the generic ones for power).
// The breaker row lock taken by recordReport serializes this per breaker; power additionally has
// a partial unique index.
// These are dashboard/email WARNINGS. They are not electrical trips and change no hardware.
// ---------------------------------------------------------------------------
function num(name, fallback) {
  const raw = process.env[name];
  const n = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(n) ? n : fallback;
}

function warningConfig(metric) {
  const generic = {
    hysteresis: num("ALERT_HYSTERESIS", 0.05),
    cooldownSeconds: num("ALERT_COOLDOWN_SECONDS", 300),
    minSamples: Math.max(1, num("ALERT_MIN_SAMPLES", 3)),
  };
  if (metric !== "power") return generic;
  return {
    hysteresis: num("POWER_ALERT_HYSTERESIS", generic.hysteresis),
    cooldownSeconds: num("POWER_ALERT_COOLDOWN_SECONDS", generic.cooldownSeconds),
    minSamples: Math.max(1, num("POWER_ALERT_MIN_SAMPLES", generic.minSamples)),
  };
}

// Kept for callers/tests that used the power-only name.
function powerAlertConfig() {
  return warningConfig("power");
}

const fmtW = (w) => `${Math.round(w).toLocaleString("en-US")} W`;

// "Likely space heater (87% match) is drawing 1,450 W, over the 1,200 W limit."
// The percentage is the classifier's match agreement, not a probability.
function powerAlertText(breaker, value, limit, guess) {
  const where = breaker.name || breaker.breaker_id;
  if (guess && !guess.is_unknown && guess.appliance_label) {
    const pct = Math.round(Number(guess.confidence) * 100);
    return `Likely ${guess.appliance_label} (${pct}% match) is drawing ${fmtW(value)} on ${where}, over the ${fmtW(limit)} limit.`;
  }
  return `${where} is drawing ${fmtW(value)}, over the ${fmtW(limit)} limit (appliance not recognized).`;
}

function warningText(breaker, m, value, limit) {
  const label = breaker.name || breaker.breaker_id;
  return `${label} reported ${value}${m.unit}, over its ${limit}${m.unit} limit.`;
}

// Returns null or { alert_id, transition: OPENED | REOPENED | RESOLVED }.
async function evaluateThresholdAlert(db, breaker, m, value, guess) {
  const limit = breaker[m.thresholdCol];
  if (value === null || value === undefined || limit === null || limit === undefined) return null;
  const { hysteresis, cooldownSeconds, minSamples } = warningConfig(m.key);

  let message;
  let label = null;
  let conf = null;
  if (m.key === "power") {
    // Only describe the appliance if the guess is recent and was made on a similar load.
    const usable = guess && isFresh(guess, liveConfig().maxGuessAgeSeconds) && matchesCurrentLoad(guess, value) ? guess : null;
    message = powerAlertText(breaker, value, limit, usable);
    label = usable && !usable.is_unknown ? usable.appliance_label : null;
    conf = usable && !usable.is_unknown ? usable.confidence : null;
  } else {
    message = warningText(breaker, m, value, limit);
  }

  if (value > limit) {
    const severity = value >= limit * 1.2 ? "High" : "Medium";
    // Keep one incident, refresh its current description, retain peak value and severity.
    const open = await db.query(
      `UPDATE alerts SET last_seen_at = NOW(), observed_value = GREATEST(observed_value, $3),
              message = $5, appliance_confidence = $6, appliance_label = $4::text,
              severity = CASE WHEN severity = 'High' OR $7::text = 'High' THEN 'High' ELSE $7::text END
       WHERE breaker_id = $1 AND metric = $2 AND resolved = FALSE RETURNING id`,
      [breaker.breaker_id, m.key, value, label, message, conf, severity]
    );
    if (open.rows.length) return null;

    // Sustained? (the current reading is already stored in readings_log)
    const recent = await db.query(
      `SELECT ${m.key} AS v FROM readings_log WHERE breaker_id = $1 AND ${m.key} IS NOT NULL ORDER BY id DESC LIMIT $2`,
      [breaker.breaker_id, minSamples]
    );
    if (recent.rows.length < minSamples || recent.rows.some((r) => !(Number(r.v) > limit))) return null;

    const reopened = await db.query(
      `UPDATE alerts SET resolved = FALSE, resolved_at = NULL, resolved_reason = NULL, last_seen_at = NOW(),
              last_occurrence_at = NOW(), occurrence_count = occurrence_count + 1,
              message = $3, severity = $4,
              observed_value = $5, threshold_value = $6, appliance_label = $7, appliance_confidence = $8
       WHERE id = (SELECT id FROM alerts WHERE breaker_id = $1 AND metric = $2 AND resolved = TRUE
                     AND resolved_at > NOW() - make_interval(secs => $9::int)
                   ORDER BY resolved_at DESC LIMIT 1)
       RETURNING id`,
      [breaker.breaker_id, m.key, message, severity, value, limit, label, conf, cooldownSeconds]
    );
    // Flapping around the limit: same incident, no new opening email.
    if (reopened.rows.length) return { alert_id: reopened.rows[0].id, metric: m.key, transition: "REOPENED" };

    const inserted = await db.query(
      `INSERT INTO alerts (device_id, breaker_id, metric, title, message, severity, observed_value, threshold_value,
                           appliance_label, appliance_confidence, last_seen_at, alert_kind, unit, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), 'WARNING', $11, NOW())
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [breaker.controller_id, breaker.breaker_id, m.key, `${m.label} above threshold`, message, severity, value, limit,
        label, conf, m.unit]
    );
    if (!inserted.rows.length) return null;
    const alert = inserted.rows[0];
    await enqueueAlertEmail(db, { alert, breaker, transition: "OPENED" });
    return { alert_id: alert.id, metric: m.key, transition: "OPENED" };
  }

  if (value < limit * (1 - hysteresis)) {
    const resolved = await db.query(
      `UPDATE alerts SET resolved = TRUE, resolved_at = NOW(), resolved_reason = 'BELOW_RESET_LEVEL'
       WHERE breaker_id = $1 AND metric = $2 AND resolved = FALSE RETURNING *`,
      [breaker.breaker_id, m.key]
    );
    for (const alert of resolved.rows) {
      // Held for the cooldown; the worker cancels it if the incident reopens meanwhile.
      await enqueueAlertEmail(db, { alert, breaker, transition: "RESOLVED", delaySeconds: cooldownSeconds });
    }
    if (resolved.rows.length) return { alert_id: resolved.rows[0].id, metric: m.key, transition: "RESOLVED" };
  }
  return null;
}

// Back-compat wrapper (power only).
async function evaluatePowerAlert(db, breaker, value, guess) {
  return evaluateThresholdAlert(db, breaker, WARNING_METRICS[3], value, guess);
}

module.exports = {
  recordReport,
  isAlias,
  isChannelOne,
  evaluatePowerAlert,
  evaluateThresholdAlert,
  powerAlertText,
  powerAlertConfig,
  warningConfig,
  WARNING_METRICS,
};
