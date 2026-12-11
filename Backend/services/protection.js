// Versioned electrical-protection configuration (desired vs applied).
//
// Saving a desired configuration does NOT change any physical trip limit. It stays PENDING
// (then DELIVERED once a controller polls it) until the firmware sends a
// PROTECTION_CONFIG_APPLIED (or _REJECTED) event for that exact version. Only then does
// breakers.protection_applied_version move.
//
// Requests are refused unless the controller's VERIFIED firmware profile supports remote
// protection configuration. Today no deployed profile does, so the UI must show protection as
// locally configured / read-only.

const { channelCapabilities } = require("./controlStatus");
const { withTransaction } = require("./tx");
const { loadOwnedBreaker, iso } = require("./breakers");

const SETTINGS = {
  current_a_max: [0.01, 100],
  voltage_v_max: [80, 300],
  voltage_v_min: [0, 260],
  power_w_max: [1, 25000],
  trip_delay_ms: [0, 60000],
};

class ProtectionError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function parseSettings(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "settings must be an object" };
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    const range = SETTINGS[k];
    if (!range) return { error: `unknown setting ${k}; allowed: ${Object.keys(SETTINGS).join(", ")}`, field: k };
    if (typeof v !== "number" || !Number.isFinite(v) || v < range[0] || v > range[1]) {
      return { error: `${k} must be a number ${range[0]}-${range[1]}`, field: k };
    }
    out[k] = v;
  }
  if (!Object.keys(out).length || !["current_a_max", "voltage_v_max", "voltage_v_min", "power_w_max"].some(k => out[k] !== undefined)) return { error: "at least one electrical limit is required" };
  if (out.voltage_v_min !== undefined && out.voltage_v_max !== undefined && out.voltage_v_min >= out.voltage_v_max) {
    return { error: "voltage_v_min must be below voltage_v_max", field: "voltage_v_min" };
  }
  return { value: out };
}

function serializeConfig(r) {
  if (!r) return null;
  return {
    version: r.version,
    settings: r.settings,
    status: r.status, // PENDING | DELIVERED | APPLIED | REJECTED | SUPERSEDED
    requested_at: iso(r.requested_at),
    delivered_at: iso(r.delivered_at),
    delivery_count: r.delivery_count,
    acknowledged_at: iso(r.acknowledged_at),
    ack_event_id: r.ack_event_id,
    failure_reason: r.failure_reason,
  };
}

async function latestPending(db, breakerId) {
  const r = await db.query(
    `SELECT * FROM protection_configs WHERE breaker_id = $1 AND status IN ('PENDING', 'DELIVERED') ORDER BY version DESC LIMIT 1`,
    [breakerId]
  );
  return r.rows[0] || null;
}

async function describe(db, row) {
  const caps = channelCapabilities(row);
  const history = await db.query(
    `SELECT * FROM protection_configs WHERE breaker_id = $1 ORDER BY version DESC LIMIT 10`,
    [row.breaker_id]
  );
  const requested = history.rows[0] || null;
  const applied = row.protection_applied_version === null || row.protection_applied_version === undefined
    ? null
    : history.rows.find((h) => h.version === row.protection_applied_version) || { version: row.protection_applied_version, settings: null, status: "APPLIED" };
  return {
    breaker_id: row.breaker_id,
    remote_configuration_supported: caps.protection_config_remote,
    firmware_profile: caps.firmware_profile,
    // Without remote support the controller's protection (if any) is configured locally in
    // firmware and not reported here.
    source: caps.protection_config_remote ? "server_requested_firmware_acknowledged" : "firmware_local_or_unsupported",
    applied_version: row.protection_applied_version ?? null,
    applied_at: iso(row.protection_applied_at),
    applied: applied && serializeConfig(applied),
    requested: serializeConfig(requested),
    in_sync: requested ? requested.status === "APPLIED" && requested.version === row.protection_applied_version : null,
    history: history.rows.map(serializeConfig),
    warning_limits_note: "Breaker thresholds (warning_limits) are notification settings and are separate from this configuration.",
  };
}

async function getForOwner(pool, userId, breakerId) {
  const row = await loadOwnedBreaker(pool, userId, breakerId);
  if (!row) return null;
  return describe(pool, row);
}

async function requestConfig(pool, userId, breakerId, rawSettings) {
  const parsed = parseSettings(rawSettings);
  if (parsed.error) throw new ProtectionError(400, "VALIDATION_ERROR", parsed.error, parsed.field ? { field: parsed.field } : undefined);
  const row = await loadOwnedBreaker(pool, userId, breakerId);
  if (!row) throw new ProtectionError(404, "BREAKER_NOT_FOUND", "Breaker not found");
  const caps = channelCapabilities(row);
  if (!caps.protection_config_remote) {
    throw new ProtectionError(409, "PROTECTION_CONFIG_UNSUPPORTED",
      "This controller's verified firmware does not accept remote protection configuration; its protection is configured locally",
      { firmware_profile: caps.firmware_profile });
  }
  if (row.contactor_state === "ON") throw new ProtectionError(409, "OUTPUT_ON", "Switch this breaker off before changing its trip limits.");
  await withTransaction(pool, async (db) => {
    await db.query(`SELECT breaker_id FROM breakers WHERE breaker_id = $1 FOR UPDATE`, [breakerId]);
    await db.query(`UPDATE commands SET status = 'SUPERSEDED' WHERE breaker_id = $1 AND action IN ('ON','ENABLE','RECOVER') AND status IN ('QUEUED','DELIVERED')`, [breakerId]);
    const next = await db.query(`SELECT COALESCE(MAX(version), 0) + 1 AS v FROM protection_configs WHERE breaker_id = $1`, [breakerId]);
    await db.query(
      `UPDATE protection_configs SET status = 'SUPERSEDED' WHERE breaker_id = $1 AND status IN ('PENDING', 'DELIVERED')`,
      [breakerId]
    );
    await db.query(
      `INSERT INTO protection_configs (breaker_id, version, settings, requested_by) VALUES ($1, $2, $3::jsonb, $4)`,
      [breakerId, next.rows[0].v, JSON.stringify(parsed.value), userId]
    );
  });
  return describe(pool, await loadOwnedBreaker(pool, userId, breakerId));
}

// For the device poll: newest pending config per channel of this controller, marked DELIVERED.
async function pollPendingForController(pool, controllerId, firmwareVersion) {
  const { firmwareCapabilities } = require("./controlStatus");
  const caps = firmwareCapabilities(firmwareVersion);
  if (!caps.protection_config_remote) return null;
  if (caps.initial_fixture_limits) {
    await pool.query(`INSERT INTO protection_configs (breaker_id, version, settings, requested_by)
      SELECT b.breaker_id, 1, jsonb_build_object('power_w_max', CASE WHEN b.channel_number = 1 THEN 75 ELSE 12 END, 'trip_delay_ms', 3000), b.user_id
      FROM breakers b WHERE b.controller_id = $1 AND b.channel_number IN (1,2)
      AND NOT EXISTS (SELECT 1 FROM protection_configs p WHERE p.breaker_id = b.breaker_id)
      ON CONFLICT DO NOTHING`, [controllerId]);
  }
  const r = await pool.query(
    `UPDATE protection_configs p
     SET status = CASE WHEN p.status = 'APPLIED' THEN p.status ELSE 'DELIVERED' END,
         delivered_at = COALESCE(delivered_at, NOW()), delivery_count = delivery_count + 1
     FROM breakers b
     WHERE b.breaker_id = p.breaker_id AND b.controller_id = $1
       AND p.version = (SELECT MAX(newest.version) FROM protection_configs newest WHERE newest.breaker_id = p.breaker_id)
       AND (p.status IN ('PENDING', 'DELIVERED') OR
         (p.status = 'APPLIED' AND p.version IS DISTINCT FROM b.protection_applied_version))
     RETURNING p.*, b.channel_number`,
    [controllerId]
  );
  return r.rows.map((p) => ({ channel_index: p.channel_number, version: p.version, settings: p.settings }));
}

module.exports = { SETTINGS, ProtectionError, parseSettings, getForOwner, requestConfig, latestPending, pollPendingForController, serializeConfig };
