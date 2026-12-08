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

export function isSensorFaulted(sensorStatus) {
  const normalizedStatus =
    typeof sensorStatus === "string" ? sensorStatus.toLowerCase() : "";
  return normalizedStatus === "error" || normalizedStatus === "offline";
}

function makeSensor(
  label,
  value,
  unit,
  threshold,
  tone,
  fresh,
  digits = 1,
  sensorStatusUnknown = false
) {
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
          : sensorStatusUnknown
            ? "Unverified"
          : "Normal",
    tone: overLimit ? "amber" : tone,
  };
}

export function mapBreakerSensors(latest, thresholds, fresh, sensorStatus) {
  if (isSensorFaulted(sensorStatus)) {
    return [
      ["Voltage", "V", "blue"],
      ["Current", "A", "navy"],
      ["Real power", "W", "blue"],
      ["Energy", "kWh", "navy"],
      ["Frequency", "Hz", "blue"],
      ["Power factor", "", "navy"],
    ].map(([label, unit]) => ({
      label,
      value: "--",
      unit,
      status: "Faulted",
      tone: "fault",
    }));
  }

  const sensorStatusUnknown =
    typeof sensorStatus !== "string" ||
    sensorStatus.toLowerCase() !== "online";
  return [
    makeSensor(
      "Voltage",
      latest?.voltage,
      "V",
      thresholds?.voltage_threshold,
      "blue",
      fresh,
      1,
      sensorStatusUnknown
    ),
    makeSensor(
      "Current",
      latest?.current,
      "A",
      thresholds?.current_threshold,
      "navy",
      fresh,
      2,
      sensorStatusUnknown
    ),
    makeSensor(
      "Real power",
      latest?.power,
      "W",
      thresholds?.power_threshold,
      "blue",
      fresh,
      1,
      sensorStatusUnknown
    ),
    makeSensor(
      "Energy",
      latest?.energy_kwh,
      "kWh",
      null,
      "navy",
      fresh,
      3,
      sensorStatusUnknown
    ),
    makeSensor(
      "Frequency",
      latest?.frequency,
      "Hz",
      null,
      "blue",
      fresh,
      2,
      sensorStatusUnknown
    ),
    makeSensor(
      "Power factor",
      latest?.power_factor,
      "",
      null,
      "navy",
      fresh,
      2,
      sensorStatusUnknown
    ),
  ];
}

export function getLiveMeasurementValue(breaker, metric) {
  if (isSensorFaulted(breaker?.health?.sensor_status)) return null;
  return measurementNumber(breaker?.latest?.[metric]);
}
