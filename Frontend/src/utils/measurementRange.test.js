import assert from "node:assert/strict";
import test from "node:test";
import {
  localDateTimeValue,
  MAX_MEASUREMENT_RANGE_MS,
  parseCustomMeasurementRange,
} from "./measurementRange.js";

test("converts local date-time inputs to ISO timestamps", () => {
  const localValue = "2026-04-15T10:30";
  const parsed = parseCustomMeasurementRange(
    localValue,
    "2026-04-15T11:30"
  );

  assert.equal(parsed.from, new Date(localValue).toISOString());
  assert.equal(parsed.durationMs, 60 * 60 * 1000);
});

test("formats a Date for a local date-time input", () => {
  const date = new Date("2026-04-15T10:30:00");
  assert.equal(localDateTimeValue(date), "2026-04-15T10:30");
});

test("accepts the backend's 31-day maximum and rejects longer ranges", () => {
  const from = new Date("2026-01-01T00:00:00");
  const to = new Date(from.getTime() + MAX_MEASUREMENT_RANGE_MS);
  const range = parseCustomMeasurementRange(
    localDateTimeValue(from),
    localDateTimeValue(to)
  );
  assert.equal(range.durationMs, MAX_MEASUREMENT_RANGE_MS);

  const longer = new Date(to.getTime() + 60 * 1000);
  assert.throws(
    () =>
      parseCustomMeasurementRange(
        localDateTimeValue(from),
        localDateTimeValue(longer)
      ),
    /cannot exceed 31 days/
  );
});

test("rejects empty, invalid, and reversed custom ranges", () => {
  assert.throws(() => parseCustomMeasurementRange("", ""), /Choose both/);
  assert.throws(
    () => parseCustomMeasurementRange("not-a-date", "2026-01-01T01:00"),
    /valid start and end/
  );
  assert.throws(
    () =>
      parseCustomMeasurementRange(
        "2026-01-01T02:00",
        "2026-01-01T01:00"
      ),
    /must be before/
  );
});
