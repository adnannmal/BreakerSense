// Controller-level, optional metadata. Never used for actuation, ML or source detection.
const METHOD = "voltage_lut_v1";
const FRESH_MS = 30000;
function parseBattery(raw) {
  if (raw === undefined) return { value: null };
  const bad = (field) => ({ error: `battery.${field} is invalid`, field: `battery.${field}` });
  if (!raw || Array.isArray(raw) || typeof raw !== "object") return bad("available");
  if (typeof raw.available !== "boolean") return bad("available");
  if (raw.estimated !== true) return bad("estimated");
  if (raw.method !== METHOD) return bad("method");
  if (!raw.available) {
    if (raw.voltage_v != null || raw.estimated_percent != null) return bad("voltage_v");
    return { value: { available: false, method: METHOD, age: 0, voltage: null, percent: null } };
  }
  if (typeof raw.voltage_v !== "number" || !Number.isFinite(raw.voltage_v) || raw.voltage_v < 2.8 || raw.voltage_v > 4.3) return bad("voltage_v");
  if (!Number.isInteger(raw.estimated_percent) || raw.estimated_percent < 0 || raw.estimated_percent > 100) return bad("estimated_percent");
  if (!Number.isInteger(raw.age_ms) || raw.age_ms < 0 || raw.age_ms >= 5000) return bad("age_ms");
  return { value: { available: true, method: METHOD, age: raw.age_ms, voltage: raw.voltage_v, percent: raw.estimated_percent } };
}
async function recordBattery(db, controllerId, battery, recordedAt) {
  if (!battery) return;
  await db.query(`INSERT INTO controller_battery
    (controller_id, available, voltage_v, estimated_percent, method, observed_at, device_recorded_at)
    VALUES ($1,$2,$3,$4,$5,NOW()-($6::int * INTERVAL '1 millisecond'),$7)
    ON CONFLICT (controller_id) DO UPDATE SET available=EXCLUDED.available,
      voltage_v=EXCLUDED.voltage_v, estimated_percent=EXCLUDED.estimated_percent,
      method=EXCLUDED.method, observed_at=EXCLUDED.observed_at, device_recorded_at=EXCLUDED.device_recorded_at
    WHERE EXCLUDED.device_recorded_at IS NULL OR controller_battery.device_recorded_at IS NULL
      OR EXCLUDED.device_recorded_at >= controller_battery.device_recorded_at`,
    [controllerId,battery.available,battery.voltage,battery.percent,battery.method,battery.age,recordedAt]);
}
function serializeBattery(row, now = Date.now()) {
  const at = row.battery_observed_at ? new Date(row.battery_observed_at).getTime() : NaN;
  const age = Number.isFinite(at) ? Math.max(0, now-at) : null;
  const fresh = age !== null && age < FRESH_MS;
  const available = fresh && row.battery_available === true;
  return {
    status: age === null ? "not_reported" : !fresh ? "stale" : available ? "available" : "unavailable",
    available, estimated: true, method: row.battery_method ?? null,
    voltage_v: available ? row.battery_voltage_v : null,
    estimated_percent: available ? row.battery_estimated_percent : null,
    observed_at: Number.isFinite(at) ? new Date(at).toISOString() : null,
    age_seconds: age === null ? null : Math.floor(age/1000),
    stale_after_seconds: FRESH_MS/1000,
  };
}
module.exports = { parseBattery, recordBattery, serializeBattery };
