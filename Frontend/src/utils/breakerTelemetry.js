function measurementNumber(value) {
  if (
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    (typeof value === "string" && !value.trim())
  ) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function makeSensor(label, value, unit, threshold, tone, fresh, digits = 1) {
  const numericValue = measurementNumber(value);
  const valid = numericValue !== null;
  const overLimit =
    valid && threshold != null && numericValue > Number(threshold);
  return {
    label,
    value: valid ? numericValue.toFixed(digits) : "--",
    unit,
    status: !valid
      ? "Unavailable"
      : !fresh
        ? "Stale"
        : overLimit
          ? "Watch"
          : "Normal",
    tone: overLimit ? "amber" : tone,
  };
}

export function mapBreakerSensors(latest, thresholds, fresh) {
  return [
    makeSensor(
      "Voltage",
      latest?.voltage,
      "V",
      thresholds?.voltage_threshold,
      "blue",
      fresh
    ),
    makeSensor(
      "Current",
      latest?.current,
      "A",
      thresholds?.current_threshold,
      "navy",
      fresh,
      2
    ),
    makeSensor(
      "Real power",
      latest?.power,
      "W",
      thresholds?.power_threshold,
      "blue",
      fresh
    ),
    makeSensor("Energy", latest?.energy_kwh, "kWh", null, "navy", fresh, 3),
    makeSensor("Frequency", latest?.frequency, "Hz", null, "blue", fresh, 2),
    makeSensor(
      "Power factor",
      latest?.power_factor,
      "",
      null,
      "navy",
      fresh,
      2
    ),
  ];
}
