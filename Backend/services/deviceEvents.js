// Controller-generated durable events: POST /api/device/v1/events (contract v0, proposed in
// docs/FAULT_EVENTS_AND_EMAIL.md — to be confirmed with the firmware and frontend owners).
//
// - Identity: (authenticated controller, event_id). A resend with identical content is DUPLICATE;
//   a resend with different content is CONFLICT and never mutates the stored event.
// - Channel -> breaker mapping is done here from the authenticated controller; a device cannot
//   name a breaker.
// - occurred_at is the controller's time or null (clock unknown). It is never fabricated from
//   receipt time; received_at is recorded separately and delayed delivery is flagged.
// - Live fault status (breakers.fault_*) changes only when the event is provably newer than the
//   status already applied: same boot_id -> compare uptime_ms; otherwise both occurred_at known
//   -> compare times. Otherwise the event is history only (STALE or UNORDERED).
// - Warning resolved != fault reset != output switched ON. Only FAULT_TRIPPED opens a fault
//   incident; only FAULT_RESET (or telemetry reporting CLEAR) resolves it. Manual OFF and the
//   demo timeout are history only and never produce a trip notification.

const crypto = require("node:crypto");
const { config } = require("../config");
const { enqueueFaultEmail } = require("./email/outbox");
const { FAULT_LABELS } = require("./email/templates");

const MAX_EVENTS = 20;
const EVENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const BOOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const EVENT_TYPES = new Set([
  "FAULT_TRIPPED",
  "FAULT_RESET",
  "OUTPUT_CHANGED",
  "DEMO_TIMEOUT_OFF",
  "PROTECTION_CONFIG_APPLIED",
  "PROTECTION_CONFIG_REJECTED",
]);
const FAULT_CODES = new Set(Object.keys(FAULT_LABELS));
const OUTPUT_CAUSES = new Set(["REMOTE_COMMAND", "LOCAL_BUTTON", "BOOT_DEFAULT", "DISARMED", "OTHER"]);
const OUTPUT_STATES = new Set(["ON", "OFF", "UNKNOWN"]);
const VALUE_RANGES = {
  current_a: [0, 200],
  voltage_v: [0, 400],
  power_w: [0, 50000],
  temperature_c: [-40, 150],
};
const KNOWN_KEYS = new Set([
  "event_id", "channel_index", "event_type", "fault_code", "output_cause", "command_id", "occurred_at",
  "boot_id", "uptime_ms", "measured", "limit", "reported_output_state", "latched",
  "protection_config_version", "reason",
]);
const MAX_PAST_DAYS = 30;

function eventConfig() {
  const n = Number(process.env.EVENT_DELAY_THRESHOLD_SECONDS);
  return { delayThresholdSeconds: Number.isFinite(n) && n > 0 ? n : 60 };
}

function parseValues(obj, field) {
  if (obj === undefined || obj === null) return { value: null };
  if (typeof obj !== "object" || Array.isArray(obj)) return { error: `${field} must be an object` };
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const range = VALUE_RANGES[k];
    if (!range) return { error: `${field}.${k} is not a supported quantity (${Object.keys(VALUE_RANGES).join(", ")})` };
    if (typeof v !== "number" || !Number.isFinite(v) || v < range[0] || v > range[1]) {
      return { error: `${field}.${k} must be a number ${range[0]}-${range[1]}` };
    }
    out[k] = v;
  }
  return { value: Object.keys(out).length ? out : null };
}

// Returns { value } (normalized event) or { error }.
function parseEvent(e, now = Date.now()) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return { error: "event must be an object" };
  for (const k of Object.keys(e)) if (!KNOWN_KEYS.has(k)) return { error: `unknown field ${k}` };
  if (typeof e.event_id !== "string" || !EVENT_ID_RE.test(e.event_id)) return { error: "event_id must be 1-64 characters: letters, numbers, . _ : -" };
  if (!Number.isInteger(e.channel_index) || e.channel_index < 1 || e.channel_index > 8) return { error: "channel_index must be an integer 1-8" };
  if (!EVENT_TYPES.has(e.event_type)) return { error: `event_type must be one of ${[...EVENT_TYPES].join(", ")}` };

  const ev = {
    event_id: e.event_id,
    channel_index: e.channel_index,
    event_type: e.event_type,
    fault_code: null,
    output_cause: null,
    command_id: null,
    occurred_at: null,
    boot_id: null,
    uptime_ms: null,
    measured: null,
    limit_values: null,
    reported_output_state: null,
    latched: null,
    protection_config_version: null,
    reason: null,
  };

  if (e.fault_code !== undefined && e.fault_code !== null) {
    if (!FAULT_CODES.has(e.fault_code)) return { error: `fault_code must be one of ${[...FAULT_CODES].join(", ")}` };
    ev.fault_code = e.fault_code;
  }
  if (ev.event_type === "FAULT_TRIPPED" && !ev.fault_code) return { error: "FAULT_TRIPPED requires fault_code" };

  if (e.output_cause !== undefined && e.output_cause !== null) {
    if (!OUTPUT_CAUSES.has(e.output_cause)) return { error: `output_cause must be one of ${[...OUTPUT_CAUSES].join(", ")}` };
    ev.output_cause = e.output_cause;
  }
  if (ev.event_type === "OUTPUT_CHANGED" && !ev.output_cause) return { error: "OUTPUT_CHANGED requires output_cause" };

  if (e.command_id !== undefined && e.command_id !== null) {
    if (typeof e.command_id !== "string" || !/^[0-9a-f-]{36}$/i.test(e.command_id)) return { error: "command_id must be a command UUID" };
    ev.command_id = e.command_id.toLowerCase();
  }

  if (e.occurred_at !== undefined && e.occurred_at !== null) {
    const d = typeof e.occurred_at === "string" ? new Date(e.occurred_at) : new Date(NaN);
    if (Number.isNaN(d.getTime())) return { error: "occurred_at must be an ISO 8601 timestamp or null" };
    if (d.getTime() > now + config().maxClockSkewSeconds * 1000) return { error: "occurred_at is in the future" };
    if (d.getTime() < now - MAX_PAST_DAYS * 86400 * 1000) return { error: `occurred_at is more than ${MAX_PAST_DAYS} days old` };
    ev.occurred_at = d;
  }
  if (e.boot_id !== undefined && e.boot_id !== null) {
    if (typeof e.boot_id !== "string" || !BOOT_ID_RE.test(e.boot_id)) return { error: "boot_id must be 1-64 characters: letters, numbers, . _ : -" };
    ev.boot_id = e.boot_id;
  }
  if (e.uptime_ms !== undefined && e.uptime_ms !== null) {
    if (!Number.isSafeInteger(e.uptime_ms) || e.uptime_ms < 0) return { error: "uptime_ms must be a non-negative integer" };
    ev.uptime_ms = e.uptime_ms;
  }
  if (!ev.occurred_at && (!ev.boot_id || ev.uptime_ms === null)) {
    return { error: "an event without occurred_at must carry boot_id and uptime_ms" };
  }

  const measured = parseValues(e.measured, "measured");
  if (measured.error) return { error: measured.error };
  ev.measured = measured.value;
  const limit = parseValues(e.limit, "limit");
  if (limit.error) return { error: limit.error };
  ev.limit_values = limit.value;

  if (e.reported_output_state !== undefined && e.reported_output_state !== null) {
    if (!OUTPUT_STATES.has(e.reported_output_state)) return { error: "reported_output_state must be ON, OFF or UNKNOWN" };
    ev.reported_output_state = e.reported_output_state;
  }
  if (ev.event_type === "DEMO_TIMEOUT_OFF" && ev.reported_output_state === "ON") return { error: "DEMO_TIMEOUT_OFF cannot report the output ON" };
  if (e.latched !== undefined && e.latched !== null) {
    if (typeof e.latched !== "boolean") return { error: "latched must be true, false or null" };
    ev.latched = e.latched;
  }
  if (e.protection_config_version !== undefined && e.protection_config_version !== null) {
    if (!Number.isInteger(e.protection_config_version) || e.protection_config_version < 0 || e.protection_config_version > 1e9) {
      return { error: "protection_config_version must be a non-negative integer" };
    }
    ev.protection_config_version = e.protection_config_version;
  }
  if (ev.event_type.startsWith("PROTECTION_CONFIG_") && !ev.protection_config_version) {
    return { error: `${ev.event_type} requires protection_config_version` };
  }
  if (e.reason !== undefined && e.reason !== null) {
    if (typeof e.reason !== "string" || e.reason.length > 200) return { error: "reason must be a string of at most 200 characters" };
    ev.reason = e.reason;
  }
  return { value: ev };
}

function canonicalHash(ev) {
  const canonical = {
    ...ev,
    occurred_at: ev.occurred_at ? ev.occurred_at.toISOString() : null,
    measured: ev.measured && Object.fromEntries(Object.entries(ev.measured).sort()),
    limit_values: ev.limit_values && Object.fromEntries(Object.entries(ev.limit_values).sort()),
  };
  const sorted = Object.fromEntries(Object.keys(canonical).sort().map((k) => [k, canonical[k]]));
  return crypto.createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

// Is event `ev` provably newer than the fault status currently applied to breaker `b`?
// Returns "APPLIED" | "STALE" | "UNORDERED".
function orderAgainstStatus(ev, b) {
  if (!b.fault_status_source) return "APPLIED"; // nothing applied yet
  if (ev.boot_id && b.fault_status_boot_id === ev.boot_id && ev.uptime_ms !== null &&
      b.fault_status_uptime_ms !== null && b.fault_status_uptime_ms !== undefined) {
    return ev.uptime_ms > Number(b.fault_status_uptime_ms) ? "APPLIED" : "STALE";
  }
  if (ev.occurred_at && b.fault_observed_at && b.fault_status_clock_known === true) {
    return ev.occurred_at.getTime() > new Date(b.fault_observed_at).getTime() ? "APPLIED" : "STALE";
  }
  return "UNORDERED";
}

async function applyFaultStatus(db, b, ev, row) {
  const tripped = ev.event_type === "FAULT_TRIPPED";
  await db.query(
    `UPDATE breakers SET fault_state = $2, fault_code = $3, fault_latched = $4, fault_reset_required = $4,
            fault_event_id = $5, fault_observed_at = COALESCE($6::timestamptz, $7::timestamptz),
            fault_status_source = 'event', fault_status_boot_id = $8, fault_status_uptime_ms = $9,
            fault_status_received_at = $7, fault_status_clock_known = $10, updated_at = NOW()
     WHERE breaker_id = $1`,
    [b.breaker_id, tripped ? "TRIPPED" : "CLEAR", tripped ? ev.fault_code : null,
      tripped ? ev.latched ?? true : ev.latched ?? false, ev.event_id, ev.occurred_at, row.received_at,
      ev.boot_id, ev.uptime_ms, Boolean(ev.occurred_at)]
  );
}

async function openFaultAlert(db, b, ev, row, effect) {
  const label = FAULT_LABELS[ev.fault_code] || ev.fault_code;
  const where = b.name || b.breaker_id;
  const firstMeasured = ev.measured ? Object.entries(ev.measured)[0] : null;
  const limitForSame = firstMeasured && ev.limit_values ? ev.limit_values[firstMeasured[0]] ?? null : null;
  const note = effect === "STALE" ? " (reported late; a newer status already applied)" : effect === "UNORDERED" ? " (order relative to current status unknown)" : "";
  const message = `${where} tripped: ${label}${firstMeasured ? ` at ${firstMeasured[1]}` : ""}${limitForSame !== null ? ` (limit ${limitForSame})` : ""}${note}.`;
  const occurredAt = ev.occurred_at || row.received_at;
  // A stale trip is history: it is recorded already resolved so it can't look like a live fault.
  const stale = effect === "STALE";
  if (!stale) {
    const existing = await db.query(
      `UPDATE alerts SET occurrence_count = occurrence_count + 1, last_occurrence_at = NOW(), last_seen_at = NOW(),
              message = $2, fault_code = $3, device_event_id = $4, protection_config_version = $5,
              observed_value = $6, threshold_value = $7, occurred_at = $8, severity = 'High'
       WHERE breaker_id = $1 AND metric = 'fault' AND resolved = FALSE RETURNING *`,
      [b.breaker_id, message, ev.fault_code, row.id, ev.protection_config_version,
        firstMeasured ? firstMeasured[1] : null, limitForSame, occurredAt]
    );
    if (existing.rows[0]) return existing.rows[0];
  }
  const inserted = await db.query(
    `INSERT INTO alerts (device_id, breaker_id, metric, title, message, severity, observed_value, threshold_value,
                         last_seen_at, alert_kind, fault_code, device_event_id, protection_config_version, occurred_at,
                         unit, resolved, resolved_at, resolved_reason)
     VALUES ($1, $2, 'fault', $3, $4, 'High', $5, $6, NOW(), 'FAULT', $7, $8, $9, $10, $11, $12,
             CASE WHEN $12 THEN NOW() ELSE NULL END, CASE WHEN $12 THEN 'SUPERSEDED_BY_NEWER_STATUS' ELSE NULL END)
     RETURNING *`,
    [b.controller_id, b.breaker_id, `Breaker tripped: ${label}`, message, firstMeasured ? firstMeasured[1] : null,
      limitForSame, ev.fault_code, row.id, ev.protection_config_version, occurredAt,
      firstMeasured ? { current_a: "A", voltage_v: "V", power_w: "W", temperature_c: "°C" }[firstMeasured[0]] : null, stale]
  );
  return inserted.rows[0];
}

async function resolveFaultAlerts(db, breakerId, reason) {
  const r = await db.query(
    `UPDATE alerts SET resolved = TRUE, resolved_at = NOW(), resolved_reason = $2
     WHERE breaker_id = $1 AND metric = 'fault' AND resolved = FALSE RETURNING *`,
    [breakerId, reason]
  );
  return r.rows;
}

async function applyProtectionAck(db, b, ev) {
  if (ev.event_type === "PROTECTION_CONFIG_APPLIED") {
    const r = await db.query(
      `UPDATE protection_configs SET status = 'APPLIED', acknowledged_at = NOW(), ack_event_id = $3, failure_reason = NULL
       WHERE breaker_id = $1 AND version = $2 AND status IN ('PENDING', 'DELIVERED', 'APPLIED')
         AND version = (SELECT MAX(version) FROM protection_configs WHERE breaker_id = $1) RETURNING version`,
      [b.breaker_id, ev.protection_config_version, ev.event_id]
    );
    if (!r.rows[0]) return "NO_MATCHING_REQUEST";
    await db.query(
      `UPDATE protection_configs SET status = 'SUPERSEDED'
       WHERE breaker_id = $1 AND version < $2 AND status IN ('PENDING', 'DELIVERED')`,
      [b.breaker_id, ev.protection_config_version]
    );
    await db.query(
      `UPDATE breakers SET protection_applied_version = $2, protection_applied_at = NOW(), updated_at = NOW()
       WHERE breaker_id = $1 AND (protection_applied_version IS NULL OR protection_applied_version < $2)`,
      [b.breaker_id, ev.protection_config_version]
    );
    return "APPLIED";
  }
  const r = await db.query(
    `UPDATE protection_configs SET status = 'REJECTED', acknowledged_at = NOW(), ack_event_id = $3, failure_reason = $4
     WHERE breaker_id = $1 AND version = $2 AND status IN ('PENDING', 'DELIVERED') RETURNING version`,
    [b.breaker_id, ev.protection_config_version, ev.event_id, ev.reason || "rejected by controller"]
  );
  return r.rows[0] ? "APPLIED" : "NO_MATCHING_REQUEST";
}

// One event inside the caller's transaction. Returns the per-event acknowledgment.
async function ingestEvent(db, controllerId, ev) {
  const hash = canonicalHash(ev);
  const prior = await db.query(
    `SELECT id, payload_hash FROM device_events WHERE controller_id = $1 AND event_id = $2`,
    [controllerId, ev.event_id]
  );
  if (prior.rows[0]) {
    return prior.rows[0].payload_hash === hash
      ? { event_id: ev.event_id, result: "DUPLICATE" }
      : { event_id: ev.event_id, result: "CONFLICT", error: { code: "EVENT_ID_CONFLICT", message: "event_id was already used with different contents" } };
  }

  const br = await db.query(
    `SELECT * FROM breakers WHERE controller_id = $1 AND channel_number = $2 FOR UPDATE`,
    [controllerId, ev.channel_index]
  );
  const b = br.rows[0] || null;

  let effect = "HISTORY_ONLY";
  if (!b) effect = "CHANNEL_NOT_ASSIGNED";
  else if (ev.event_type === "FAULT_TRIPPED" || ev.event_type === "FAULT_RESET") effect = orderAgainstStatus(ev, b);

  const delaySeconds = ev.occurred_at ? Math.max(0, (Date.now() - ev.occurred_at.getTime()) / 1000) : null;
  const inserted = await db.query(
    `INSERT INTO device_events (controller_id, event_id, breaker_id, channel_index, event_type, fault_code, output_cause,
                                command_id, occurred_at, boot_id, uptime_ms, delivery_delay_seconds, delayed, measured,
                                limit_values, reported_output_state, latched, protection_config_version, reason,
                                payload_hash, status_effect)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, $17, $18, $19, $20, $21)
     ON CONFLICT (controller_id, event_id) DO NOTHING
     RETURNING *`,
    [controllerId, ev.event_id, b ? b.breaker_id : null, ev.channel_index, ev.event_type, ev.fault_code, ev.output_cause,
      ev.command_id, ev.occurred_at, ev.boot_id, ev.uptime_ms, delaySeconds === null ? null : Math.round(delaySeconds * 10) / 10,
      delaySeconds === null ? null : delaySeconds > eventConfig().delayThresholdSeconds,
      ev.measured && JSON.stringify(ev.measured), ev.limit_values && JSON.stringify(ev.limit_values),
      ev.reported_output_state, ev.latched, ev.protection_config_version, ev.reason, hash, effect]
  );
  const row = inserted.rows[0];
  if (!row) {
    // Lost a race with an identical concurrent request; report as the stored version dictates.
    const again = await db.query(`SELECT payload_hash FROM device_events WHERE controller_id = $1 AND event_id = $2`, [controllerId, ev.event_id]);
    return again.rows[0]?.payload_hash === hash
      ? { event_id: ev.event_id, result: "DUPLICATE" }
      : { event_id: ev.event_id, result: "CONFLICT", error: { code: "EVENT_ID_CONFLICT", message: "event_id was already used with different contents" } };
  }

  const ack = { event_id: ev.event_id, result: "ACCEPTED", breaker_id: b ? b.breaker_id : null, status_effect: effect };
  if (!b) return ack;

  if (ev.event_type === "FAULT_TRIPPED") {
    if (effect === "APPLIED") await applyFaultStatus(db, b, ev, row);
    const alert = await openFaultAlert(db, b, ev, row, effect);
    await enqueueFaultEmail(db, { ev: row, breaker: b, alertId: alert.id, transition: "FAULT_TRIPPED" });
  } else if (ev.event_type === "FAULT_RESET") {
    let resolved = [];
    if (effect === "APPLIED") {
      await applyFaultStatus(db, b, ev, row);
      resolved = await resolveFaultAlerts(db, b.breaker_id, "FAULT_RESET_REPORTED");
      if (resolved.length) await enqueueFaultEmail(db, { ev: row, breaker: b, alertId: resolved[0].id, transition: "FAULT_RESET" });
    }
    // A newer CLEAR snapshot may already have closed this same incident. That
    // does not erase the reset event's notification, and must not clear a newer trip.
    if (!resolved.length && b.fault_state === "CLEAR" && b.fault_latched === false && b.fault_status_source === "telemetry") {
      const latest = await db.query(`SELECT a.*, e.occurred_at AS trip_time, e.boot_id AS trip_boot,
        e.uptime_ms AS trip_uptime FROM alerts a JOIN device_events e ON e.id = a.device_event_id
        WHERE a.breaker_id = $1 AND a.metric = 'fault' ORDER BY a.id DESC LIMIT 1`, [b.breaker_id]);
      const incident = latest.rows[0];
      const followsTrip = incident && orderAgainstStatus(ev, {
        fault_status_source: "event", fault_status_boot_id: incident.trip_boot,
        fault_status_uptime_ms: incident.trip_uptime, fault_observed_at: incident.trip_time,
        fault_status_clock_known: Boolean(incident.trip_time),
      }) === "APPLIED";
      if (incident?.resolved && incident.resolved_reason === "TELEMETRY_REPORTS_CLEAR" && followsTrip) {
        await enqueueFaultEmail(db, { ev: row, breaker: b, alertId: incident.id, transition: "FAULT_RESET" });
      }
    }
  } else if (ev.event_type === "PROTECTION_CONFIG_APPLIED" || ev.event_type === "PROTECTION_CONFIG_REJECTED") {
    ack.protection_config = await applyProtectionAck(db, b, ev);
  }
  return ack;
}

function serializeEvent(r) {
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  return {
    id: String(r.id),
    event_id: r.event_id,
    controller_id: r.controller_id,
    breaker_id: r.breaker_id,
    channel_index: r.channel_index,
    event_type: r.event_type,
    fault_code: r.fault_code,
    output_cause: r.output_cause,
    command_id: r.command_id,
    occurred_at: iso(r.occurred_at),
    clock_known: Boolean(r.occurred_at),
    boot_id: r.boot_id,
    uptime_ms: r.uptime_ms === null ? null : Number(r.uptime_ms),
    received_at: iso(r.received_at),
    delivery_delay_seconds: r.delivery_delay_seconds,
    delayed: r.delayed,
    measured: r.measured,
    limit: r.limit_values,
    reported_output_state: r.reported_output_state,
    latched: r.latched,
    protection_config_version: r.protection_config_version,
    reason: r.reason,
    status_effect: r.status_effect,
  };
}

module.exports = {
  orderAgainstStatus,
  MAX_EVENTS,
  EVENT_TYPES,
  FAULT_CODES,
  parseEvent,
  canonicalHash,
  orderAgainstStatus,
  ingestEvent,
  resolveFaultAlerts,
  serializeEvent,
};
