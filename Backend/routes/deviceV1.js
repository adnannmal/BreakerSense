// /api/device/v1 — controller (ESP32) API, authenticated with X-API-Key.
//   POST /telemetry               multi-channel readings / heartbeat
//   POST /commands/poll           pending ON/OFF commands for this controller
//   POST /commands/:command_id/ack APPLIED | FAILED | REJECTED
//   POST /events                  durable controller events (fault trip/reset, output changes,
//                                 demo timeout, protection-config acks) — contract v0
// The controller is identified by body.controller_id + its key. Channel -> breaker mapping is
// done on the server; a controller can never address another controller's breakers.

const express = require("express");
const { pool } = require("../db");
const { config } = require("../config");
const { requireDeviceAuth } = require("../middleware/deviceAuth");
const { rateLimit } = require("../middleware/rateLimit");
const { apiError } = require("../middleware/errors");
const { parseMeasurements, hasMeasurement, V1_FIELDS } = require("../validation/readings");
const { recordReport } = require("../services/ingest");
const { withTransaction } = require("../services/tx");
const { MAX_EVENTS, parseEvent, ingestEvent } = require("../services/deviceEvents");
const { pollPendingForController } = require("../services/protection");
const { firmwareCapabilities } = require("../services/controlStatus");
const { pollCommands, ackCommand, serializeCommand, CommandError } = require("../services/commands");

const { parseBattery, recordBattery } = require("../services/battery");
const MAX_CHANNELS = 8;

// Optional, additive per-channel fault status (contract v0). Absent = unknown/unsupported, which
// leaves the stored fault status untouched. Never used to grant capabilities.
//   fault_state: "CLEAR" | "TRIPPED", fault_code, fault_latched: bool, fault_event_id,
//   protection_config_version (the version the firmware has APPLIED)
const FAULT_CODES = new Set(["OVER_CURRENT", "OVER_VOLTAGE", "UNDER_VOLTAGE", "OVER_POWER", "OVER_TEMPERATURE", "SENSOR_FAILURE", "OTHER"]);
function parseChannelFault(ch, i) {
  const at = (f) => `channels[${i}].${f}`;
  const has = (k) => ch[k] !== undefined && ch[k] !== null;
  if (!has("fault_state")) {
    for (const k of ["fault_code", "fault_latched", "fault_event_id", "protection_config_version"]) {
      if (has(k)) return { error: `${at(k)} requires ${at("fault_state")}`, field: at(k) };
    }
    return { value: null };
  }
  if (!["CLEAR", "TRIPPED"].includes(ch.fault_state)) return { error: `${at("fault_state")} must be CLEAR or TRIPPED`, field: at("fault_state") };
  if (has("fault_code") && !FAULT_CODES.has(ch.fault_code)) return { error: `${at("fault_code")} is not a known fault code`, field: at("fault_code") };
  if (ch.fault_state === "TRIPPED" && !has("fault_code")) return { error: `${at("fault_code")} is required when TRIPPED`, field: at("fault_code") };
  if (has("fault_latched") && typeof ch.fault_latched !== "boolean") return { error: `${at("fault_latched")} must be true or false`, field: at("fault_latched") };
  if (has("fault_event_id") && (typeof ch.fault_event_id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(ch.fault_event_id))) {
    return { error: `${at("fault_event_id")} is invalid`, field: at("fault_event_id") };
  }
  if (has("protection_config_version") && (!Number.isInteger(ch.protection_config_version) || ch.protection_config_version < 0)) {
    return { error: `${at("protection_config_version")} must be a non-negative integer`, field: at("protection_config_version") };
  }
  return {
    value: {
      state: ch.fault_state,
      code: ch.fault_code ?? null,
      latched: has("fault_latched") ? ch.fault_latched : null,
      eventId: ch.fault_event_id ?? null,
      appliedVersion: ch.protection_config_version ?? null,
    },
  };
}

function parseTelemetry(body) {
  const { sequence, recorded_at, firmware_version, channels } = body || {};
  const bootId = body?.control_boot_id ?? null;
  if (bootId !== null && (typeof bootId !== "string" || !/^[0-9a-f]{16}$/.test(bootId))) return { error: "control_boot_id must be 16 hexadecimal characters", field: "control_boot_id" };
  const battery = parseBattery(body?.battery);
  if (battery.error) return battery;
  if (sequence !== undefined && sequence !== null && (!Number.isSafeInteger(sequence) || sequence < 0)) {
    return { error: "sequence must be a non-negative integer", field: "sequence" };
  }
  if (firmware_version !== undefined && firmware_version !== null && (typeof firmware_version !== "string" || firmware_version.length > 32)) {
    return { error: "firmware_version must be a string of at most 32 characters", field: "firmware_version" };
  }
  let recordedAt = null;
  let recordedKey = "";
  const warnings = [];
  if (recorded_at !== undefined && recorded_at !== null) {
    const d = typeof recorded_at === "string" ? new Date(recorded_at) : new Date(NaN);
    if (Number.isNaN(d.getTime())) return { error: "recorded_at must be an ISO 8601 timestamp", field: "recorded_at" };
    recordedKey = d.toISOString();
    if (Math.abs(d.getTime() - Date.now()) > config().maxClockSkewSeconds * 1000) warnings.push("recorded_at_ignored_clock_skew");
    else recordedAt = d;
  }
  if (!Array.isArray(channels) || channels.length === 0 || channels.length > MAX_CHANNELS) {
    return { error: `channels must be a list of 1-${MAX_CHANNELS} channel reports`, field: "channels" };
  }

  const seen = new Set();
  const parsed = [];
  for (const [i, ch] of channels.entries()) {
    const idx = ch?.channel_index;
    if (!Number.isInteger(idx) || idx < 1 || idx > MAX_CHANNELS) {
      return { error: `channels[${i}].channel_index must be an integer 1-${MAX_CHANNELS}`, field: `channels[${i}].channel_index` };
    }
    if (seen.has(idx)) return { error: `channel_index ${idx} appears twice`, field: `channels[${i}].channel_index` };
    seen.add(idx);

    const m = parseMeasurements(ch, V1_FIELDS);
    if (m.error) return { error: `channels[${i}].${m.error}`, field: `channels[${i}].${m.field}` };

    if (ch.sensor_ok !== undefined && ch.sensor_ok !== null && typeof ch.sensor_ok !== "boolean") {
      return { error: `channels[${i}].sensor_ok must be true or false`, field: `channels[${i}].sensor_ok` };
    }
    if (ch.sensor_ok === false && hasMeasurement(m.values)) {
      return { error: `channels[${i}]: a sensor_ok=false report must not include measurements`, field: `channels[${i}].sensor_ok` };
    }
    const state = ch.reported_output_state ?? null;
    if (state !== null && !["ON", "OFF", "UNKNOWN"].includes(state)) {
      return { error: `channels[${i}].reported_output_state must be ON, OFF or UNKNOWN`, field: `channels[${i}].reported_output_state` };
    }
    if (ch.control_enabled !== undefined && typeof ch.control_enabled !== "boolean") return { error: "control_enabled must be true or false", field: `channels[${i}].control_enabled` };
    if (ch.control_paused !== undefined && typeof ch.control_paused !== "boolean") return { error: "control_paused must be true or false", field: `channels[${i}].control_paused` };
    const fault = parseChannelFault(ch, i);
    if (fault.error) return fault;
    parsed.push({
      channel_index: idx,
      controlEnabled: ch.control_enabled ?? null,
      controlPaused: ch.control_paused ?? null,
      values: m.values,
      sensorStatus: ch.sensor_ok === false ? "error" : hasMeasurement(m.values) ? "online" : null,
      contactorState: state === "UNKNOWN" ? null : state,
      fault: fault.value,
    });
  }
  return { sequence: sequence ?? null, recordedAt, recordedKey, firmwareVersion: firmware_version ?? null, channels: parsed, warnings, battery: battery.value, bootId };
}

function createDeviceV1Router() {
  const router = express.Router();
  const limiter = rateLimit({
    name: "device",
    windowMs: 60_000,
    max: 120,
    key: (req) => `${req.ip}:${req.body?.controller_id ?? req.body?.device_id ?? "?"}`,
  });
  router.use(limiter, requireDeviceAuth);

  router.post("/telemetry", async (req, res) => {
    const t = parseTelemetry(req.body);
    if (t.error) return apiError(res, 400, "VALIDATION_ERROR", t.error, { field: t.field });

    try {
      // One transaction for the whole packet: receipt, sequence, every channel, alerts and any
      // email outbox rows commit together, or nothing does and the device gets a 500 to retry.
      const result = await withTransaction(pool, async (db) => {
        if (t.sequence !== null) {
          // Durable idempotency: a sample is (controller, sequence, device timestamp). An exact
          // retry is acknowledged as a duplicate and not stored twice, even after a restart.
          const receipt = await db.query(
            `INSERT INTO telemetry_receipts (controller_id, sequence, recorded_key) VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING RETURNING sequence`,
            [req.deviceId, t.sequence, t.recordedKey]
          );
          if (!receipt.rows.length) return { duplicate: true };
        }
        const priorEnvelope = await db.query(`SELECT last_sequence, control_boot_id FROM devices WHERE device_id = $1 FOR UPDATE`, [req.deviceId]);
        const currentEnvelope = t.sequence !== null && (priorEnvelope.rows[0]?.last_sequence === null ||
          Number(t.sequence) >= Number(priorEnvelope.rows[0]?.last_sequence ?? 0));
        await db.query(
          `UPDATE devices SET last_sequence = CASE WHEN $2::bigint IS NULL THEN last_sequence ELSE GREATEST(COALESCE(last_sequence,$2),$2) END,
           firmware_version = CASE WHEN $4::boolean THEN COALESCE($3, firmware_version) ELSE firmware_version END WHERE device_id = $1`,
          [req.deviceId, t.sequence, t.firmwareVersion, currentEnvelope || t.sequence === null]
        );

        await recordBattery(db, req.deviceId, t.battery, t.recordedAt);
        if (t.bootId && currentEnvelope) {
          await db.query(`UPDATE devices SET control_boot_id = $2 WHERE device_id = $1`, [req.deviceId, t.bootId]);
          await db.query(`UPDATE commands SET status = 'SUPERSEDED', failure_reason = 'Controller restarted; request again'
            WHERE controller_id = $1 AND requested_boot_id IS NOT NULL AND requested_boot_id <> $2 AND status IN ('QUEUED','DELIVERED')`, [req.deviceId, t.bootId]);
        }

        // A reported applied protection version is only trusted from a verified profile that reports it.
        const fw = await db.query(`SELECT firmware_version FROM devices WHERE device_id = $1`, [req.deviceId]);
        const reportsProtection = firmwareCapabilities(fw.rows[0]?.firmware_version).protection_config_reported;

        const { rows: breakers } = await db.query(`SELECT * FROM breakers WHERE controller_id = $1 ORDER BY channel_number`, [req.deviceId]);
        const byChannel = new Map(breakers.map((b) => [b.channel_number, b]));

        const results = [];
        // Lock order is by channel number, so concurrent packets cannot deadlock.
        for (const ch of [...t.channels].sort((a, b) => a.channel_index - b.channel_index)) {
          const breaker = byChannel.get(ch.channel_index);
          if (!breaker) {
            results.push({ channel_index: ch.channel_index, breaker_id: null, result: "CHANNEL_NOT_ASSIGNED" });
            continue;
          }
          const out = await recordReport(db, {
            breaker,
            values: ch.values,
            contactorState: ch.contactorState,
            sensorStatus: ch.sensorStatus,
            sequence: t.sequence,
            deviceRecordedAt: t.recordedAt,
            source: "v1",
            fault: ch.fault && !reportsProtection ? { ...ch.fault, appliedVersion: null } : ch.fault,
          });
          if (currentEnvelope && out.current !== false && ch.controlEnabled !== null && firmwareCapabilities(fw.rows[0]?.firmware_version).requires_boot_identity) {
            await db.query(`UPDATE breakers SET control_enabled = $2, control_paused = COALESCE($3,control_paused), control_status_at = NOW() WHERE breaker_id = $1`, [breaker.breaker_id, ch.controlEnabled, ch.controlPaused]);
          }
          results.push({
            channel_index: ch.channel_index,
            breaker_id: breaker.breaker_id,
            breaker_name: breaker.name || breaker.breaker_id,
            result: out.stored ? (out.latest_updated ? "STORED" : "STORED_OUT_OF_ORDER") : "STATUS_ONLY",
            ...(out.current === false && { live_state_updated: false }),
          });
        }
        // Keep the device's channel order in the response.
        const order = new Map(t.channels.map((c, i) => [c.channel_index, i]));
        results.sort((a, b) => order.get(a.channel_index) - order.get(b.channel_index));
        return { duplicate: false, results };
      });

      if (result.duplicate) {
        return res.json({ controller_id: req.deviceId, duplicate: true, sequence: t.sequence, server_time: new Date().toISOString() });
      }
      return res.json({
        controller_id: req.deviceId,
        sequence: t.sequence,
        duplicate: false,
        channels: result.results,
        warnings: t.warnings,
        server_time: new Date().toISOString(),
      });
    } catch (err) {
      console.error("v1 telemetry error:", err.message);
      return apiError(res, 500, "INTERNAL_ERROR", "Could not store telemetry");
    }
  });

  // POST /events { controller_id, events: [ ... up to 20 ] }
  // Per-event acknowledgment: ACCEPTED | DUPLICATE (already stored, identical) | CONFLICT (same
  // event_id, different contents; original kept) | INVALID (malformed; will never be accepted).
  // The firmware may drop an event once it is ACCEPTED, DUPLICATE, CONFLICT or INVALID; anything
  // else (HTTP 5xx, timeout) must be retried with the same event_id. Acks are sent only after commit.
  router.post("/events", async (req, res) => {
    const events = req.body?.events;
    if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS) {
      return apiError(res, 400, "VALIDATION_ERROR", `events must be a list of 1-${MAX_EVENTS} events`, { field: "events" });
    }
    const parsed = events.map((e) => parseEvent(e));
    const ids = parsed.filter((p) => p.value).map((p) => p.value.event_id);
    if (new Set(ids).size !== ids.length) {
      return apiError(res, 400, "VALIDATION_ERROR", "the same event_id appears twice in one request", { field: "events" });
    }
    try {
      const acks = await withTransaction(pool, async (db) => {
        const out = [];
        // Lock breakers in channel order to avoid deadlocks between concurrent batches.
        const order = parsed.map((p, i) => ({ p, i })).sort((a, b) => (a.p.value?.channel_index ?? 0) - (b.p.value?.channel_index ?? 0));
        for (const { p, i } of order) {
          if (p.error) {
            const id = typeof events[i]?.event_id === "string" ? events[i].event_id.slice(0, 64) : null;
            out[i] = { index: i, event_id: id, result: "INVALID", error: { code: "VALIDATION_ERROR", message: p.error } };
            continue;
          }
          out[i] = { index: i, ...(await ingestEvent(db, req.deviceId, p.value)) };
        }
        return out;
      });
      return res.json({ controller_id: req.deviceId, contract_version: "v0", results: acks, server_time: new Date().toISOString() });
    } catch (err) {
      console.error("v1 events error:", err.message);
      return apiError(res, 500, "INTERNAL_ERROR", "Could not store events; retry with the same event_id");
    }
  });

  router.post("/commands/poll", async (req, res) => {
    try {
      const fw = await pool.query(`SELECT firmware_version, control_boot_id FROM devices WHERE device_id = $1`, [req.deviceId]);
      if (firmwareCapabilities(fw.rows[0]?.firmware_version).requires_boot_identity && (!req.body?.control_boot_id || req.body.control_boot_id !== fw.rows[0]?.control_boot_id)) return apiError(res, 409, "STARTUP_PENDING", "Waiting for this controller's current startup heartbeat");
      const commands = await pollCommands(pool, req.deviceId);
      // Only for verified protection-capable firmware; absent for current demo firmware.
      const protectionConfigs = await pollPendingForController(pool, req.deviceId, fw.rows[0]?.firmware_version);
      return res.json({
        ...(protectionConfigs && { protection_configs: protectionConfigs }),
        controller_id: req.deviceId,
        commands: commands.map((c) => ({
          command_id: c.command_id,
          breaker_id: c.breaker_id,
          channel_index: c.channel_number,
          action: c.action,
          ...(c.requested_boot_id && { control_boot_id: c.requested_boot_id }),
          ...(c.requested_protection_version !== null && { protection_config_version: c.requested_protection_version }),
          ...(c.expected_fault_event_id && { expected_fault_event_id: c.expected_fault_event_id }),
          created_at: new Date(c.created_at).toISOString(),
          expires_at: new Date(c.expires_at).toISOString(),
          delivery_count: c.delivery_count,
        })),
        server_time: new Date().toISOString(),
      });
    } catch (err) {
      console.error("v1 command poll error:", err.message);
      return apiError(res, 500, "INTERNAL_ERROR", "Could not fetch commands");
    }
  });

  router.post("/commands/:command_id/ack", async (req, res) => {
    const b = req.body || {};
    try {
      const { command, duplicate } = await ackCommand(pool, req.deviceId, req.params.command_id, {
        result: b.result,
        reportedState: b.reported_output_state ?? null,
        reason: b.reason ?? null,
      });
      return res.json({ ...serializeCommand(command), duplicate });
    } catch (err) {
      if (err instanceof CommandError) return apiError(res, err.status, err.code, err.message, err.details);
      console.error("v1 command ack error:", err.message);
      return apiError(res, 500, "INTERNAL_ERROR", "Could not record acknowledgment");
    }
  });

  return router;
}

module.exports = { createDeviceV1Router, parseTelemetry };
