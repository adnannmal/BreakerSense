// Store one breaker's telemetry report (shared by legacy POST /readings and v1 telemetry).
//
// Rules:
// - Server time (NOW()) is the authoritative timestamp; a device-supplied recorded_at is kept
//   separately and only used to stop out-of-order packets from replacing the latest value.
// - Status-only / sensor-error reports update health + contactor state but never touch the
//   latest good measurement or history.
// - Channel 1 keeps the old `readings` table and devices.status in sync, even when its logical
//   breaker ID is distinct from the controller ID.

const { hasMeasurement } = require("../validation/readings");
const { classifyLive, liveConfig, isFresh } = require("../ml/live");

// Which metrics raise simple threshold alerts. Power has its own rule below (hysteresis,
// cooldown and the appliance guess in the message).
const ALERT_METRICS = [
  { key: "current", label: "Current", unit: "A", thresholdCol: "current_threshold" },
  { key: "voltage", label: "Voltage", unit: "V", thresholdCol: "voltage_threshold" },
  { key: "temperature", label: "Temperature", unit: "°C", thresholdCol: "temperature_threshold" },
];

function isChannelOne(breaker) {
  return breaker.channel_number === 1;
}

function isAlias(breaker) {
  return breaker.breaker_id === breaker.controller_id && isChannelOne(breaker);
}

async function recordReport(db, report) {
  const { breaker, values, contactorState = null, sequence = null, deviceRecordedAt = null, source } = report;
  const measured = hasMeasurement(values);
  const sensorStatus = report.sensorStatus ?? (measured ? "online" : null);

  await db.query(
    `UPDATE breakers
     SET last_seen_at = NOW(),
         contactor_state = COALESCE($2::text, contactor_state),
         contactor_state_at = CASE WHEN $2::text IS NULL THEN contactor_state_at ELSE NOW() END,
         sensor_status = COALESCE($3::text, sensor_status),
         sensor_status_at = CASE WHEN $3::text IS NULL THEN sensor_status_at ELSE NOW() END,
         updated_at = NOW()
     WHERE breaker_id = $1`,
    [breaker.breaker_id, contactorState, sensorStatus]
  );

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

  if (!measured) return { stored: false, sensor_status: sensorStatus, contactor_state: contactorState };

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
  const latestUpdated = latest.rows.length > 0;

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

  // Live appliance guess (throttled, saved to ml_predictions). Never blocks storing the reading.
  const guess = await classifyLive(db, breaker, v.power);

  await evaluateAlerts(db, breaker, v);
  await evaluatePowerAlert(db, breaker, v.power, guess);

  return {
    stored: true,
    latest_updated: latestUpdated,
    reading_id: String(log.rows[0].id),
    measured_at: new Date(measuredAt).toISOString(),
    legacyRow,
  };
}

// One open alert per breaker+metric; auto-resolves when the value is back within limits.
async function evaluateAlerts(db, breaker, values) {
  const label = breaker.name || breaker.breaker_id;
  for (const m of ALERT_METRICS) {
    const value = values[m.key];
    const limit = breaker[m.thresholdCol];
    if (value === null || limit === null || limit === undefined) continue;

    if (value > limit) {
      const open = await db.query(
        `SELECT id FROM alerts WHERE breaker_id = $1 AND metric = $2 AND resolved = FALSE LIMIT 1`,
        [breaker.breaker_id, m.key]
      );
      if (open.rows.length === 0) {
        await db.query(
          `INSERT INTO alerts (device_id, breaker_id, metric, title, message, severity) VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            breaker.controller_id,
            breaker.breaker_id,
            m.key,
            `${m.label} above threshold`,
            `${label} reported ${value}${m.unit}, over its ${limit}${m.unit} limit.`,
            value >= limit * 1.2 ? "High" : "Medium",
          ]
        );
      }
    } else {
      await db.query(
        `UPDATE alerts SET resolved = TRUE WHERE breaker_id = $1 AND metric = $2 AND resolved = FALSE`,
        [breaker.breaker_id, m.key]
      );
    }
  }
}

// ---------------------------------------------------------------------------
// High-power alert
//   opens   when power > power_threshold for POWER_ALERT_MIN_SAMPLES readings in a row (default 3,
//           about 9 s), so one noisy sample or a startup surge doesn't alert
//   stays   open (one row, last_seen_at updated) while power stays above the reset level
//   resolves when power < power_threshold * (1 - POWER_ALERT_HYSTERESIS)   (default 5% below)
//   reopens the SAME row if it trips again within POWER_ALERT_COOLDOWN_SECONDS (default 300)
// A partial unique index guarantees at most one open power alert per breaker.
// ---------------------------------------------------------------------------
function powerAlertConfig() {
  const num = (name, fallback) => {
    const n = Number(process.env[name]);
    return process.env[name] !== undefined && process.env[name] !== "" && Number.isFinite(n) ? n : fallback;
  };
  return {
    hysteresis: num("POWER_ALERT_HYSTERESIS", 0.05),
    cooldownSeconds: num("POWER_ALERT_COOLDOWN_SECONDS", 300),
    minSamples: Math.max(1, num("POWER_ALERT_MIN_SAMPLES", 3)),
  };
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

async function evaluatePowerAlert(db, breaker, value, guess) {
  const limit = breaker.power_threshold;
  if (value === null || value === undefined || limit === null || limit === undefined) return;
  const { hysteresis, cooldownSeconds, minSamples } = powerAlertConfig();
  // Only describe the appliance if the guess is recent and was made on a similar load.
  const usable =
    guess && isFresh(guess, liveConfig().maxGuessAgeSeconds) &&
    (guess.power_w === null || Math.abs(Number(guess.power_w) - value) <= 0.25 * Math.max(value, Number(guess.power_w)))
      ? guess
      : null;

  if (value > limit) {
    const message = powerAlertText(breaker, value, limit, usable);
    const severity = value >= limit * 1.2 ? "High" : "Medium";
    const label = usable && !usable.is_unknown ? usable.appliance_label : null;
    const conf = usable && !usable.is_unknown ? usable.confidence : null;

    // Already alerting: keep the one row, and name the appliance once a guess is available.
    const open = await db.query(
      `UPDATE alerts SET last_seen_at = NOW(), observed_value = GREATEST(observed_value, $2),
              message = CASE WHEN appliance_label IS NULL AND $3::text IS NOT NULL THEN $4 ELSE message END,
              appliance_confidence = CASE WHEN appliance_label IS NULL AND $3::text IS NOT NULL THEN $5 ELSE appliance_confidence END,
              appliance_label = COALESCE(appliance_label, $3::text)
       WHERE breaker_id = $1 AND metric = 'power' AND resolved = FALSE RETURNING id`,
      [breaker.breaker_id, value, label, message, conf]
    );
    if (open.rows.length) return;

    // Sustained? (the current reading is already stored in readings_log)
    const recent = await db.query(
      `SELECT power FROM readings_log WHERE breaker_id = $1 AND power IS NOT NULL ORDER BY id DESC LIMIT $2`,
      [breaker.breaker_id, minSamples]
    );
    if (recent.rows.length < minSamples || recent.rows.some((r) => !(Number(r.power) > limit))) return;

    const reopened = await db.query(
      `UPDATE alerts SET resolved = FALSE, resolved_at = NULL, last_seen_at = NOW(),
              last_occurrence_at = NOW(), occurrence_count = occurrence_count + 1,
              message = $2, severity = $3,
              observed_value = $4, threshold_value = $5, appliance_label = $6, appliance_confidence = $7
       WHERE id = (SELECT id FROM alerts WHERE breaker_id = $1 AND metric = 'power' AND resolved = TRUE
                     AND resolved_at > NOW() - make_interval(secs => $8::int)
                   ORDER BY resolved_at DESC LIMIT 1)
       RETURNING id`,
      [breaker.breaker_id, message, severity, value, limit, label, conf, cooldownSeconds]
    );
    if (reopened.rows.length) return; // flapping around the limit: same alert, not a new one

    await db.query(
      `INSERT INTO alerts (device_id, breaker_id, metric, title, message, severity, observed_value, threshold_value,
                           appliance_label, appliance_confidence, last_seen_at)
       VALUES ($1, $2, 'power', 'Power above threshold', $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (breaker_id) WHERE metric = 'power' AND resolved = FALSE DO NOTHING`,
      [breaker.controller_id, breaker.breaker_id, message, severity, value, limit, label, conf]
    );
  } else if (value < limit * (1 - hysteresis)) {
    await db.query(
      `UPDATE alerts SET resolved = TRUE, resolved_at = NOW()
       WHERE breaker_id = $1 AND metric = 'power' AND resolved = FALSE`,
      [breaker.breaker_id]
    );
  }
}

module.exports = { recordReport, isAlias, isChannelOne, evaluatePowerAlert, powerAlertText };
