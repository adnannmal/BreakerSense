export const MAX_MEASUREMENT_RANGE_MS = 31 * 24 * 60 * 60 * 1000;

export function localDateTimeValue(date) {
  const localDate = new Date(
    date.getTime() - date.getTimezoneOffset() * 60 * 1000
  );
  return localDate.toISOString().slice(0, 16);
}

export function parseCustomMeasurementRange(fromValue, toValue) {
  if (!fromValue || !toValue) {
    throw new Error("Choose both a start and end date and time.");
  }

  const from = new Date(fromValue);
  const to = new Date(toValue);
  const fromTime = from.getTime();
  const toTime = to.getTime();
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime)) {
    throw new Error("Enter valid start and end date and times.");
  }
  if (fromTime >= toTime) {
    throw new Error("The start date and time must be before the end.");
  }
  if (toTime - fromTime > MAX_MEASUREMENT_RANGE_MS) {
    throw new Error("The selected range cannot exceed 31 days.");
  }

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    durationMs: toTime - fromTime,
  };
}
