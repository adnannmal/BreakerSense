// Expire locally too, so an open tab cannot show a frozen % during API failure.
export function batteryStatus(battery, now = Date.now()) {
  const at = typeof battery?.observed_at === "string" ? Date.parse(battery.observed_at) : NaN;
  const percent = battery?.estimated_percent;
  const volts = battery?.voltage_v;
  const fresh = Number.isFinite(at) && at <= now+5000 && now-at < 30000;
  if (battery?.available !== true || battery?.estimated !== true || battery?.method !== "voltage_lut_v1" || !fresh ||
      !Number.isInteger(percent) || percent < 0 || percent > 100 ||
      typeof volts !== "number" || !Number.isFinite(volts) || volts < 2.8 || volts > 4.3) {
    return { available: false, label: "Unavailable", detail: battery?.status === "stale" || (Number.isFinite(at) && !fresh) ? "Battery reading is stale" : "No valid battery reading" };
  }
  return { available: true, label: `~${percent}%`, detail: `${volts.toFixed(2)} V · Estimated from voltage` };
}
