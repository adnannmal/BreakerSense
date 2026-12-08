// Runtime validation coverage for: mapping real PZEM measurements to the dashboard.
import assert from "node:assert/strict";
import test from "node:test";
import {
  getLiveMeasurementValue,
  mapBreakerSensors,
} from "./breakerTelemetry.js";

test("maps reported PZEM fields with their units and threshold state", () => {
  const sensors = mapBreakerSensors(
    {
      voltage: "230.4",
      current: "0.52",
      power: 112.8,
      energy_kwh: "1.2345",
      frequency: 50,
      power_factor: 0.91,
    },
    {
      voltage_threshold: 240,
      current_threshold: 0.5,
      power_threshold: 200,
    },
    true,
    "online"
  );

  assert.deepEqual(
    sensors.map(({ label, value, unit, status, tone }) => [
      label,
      value,
      unit,
      status,
      tone,
    ]),
    [
      ["Voltage", "230.4", "V", "Normal", "blue"],
      ["Current", "0.52", "A", "Watch", "amber"],
      ["Real power", "112.8", "W", "Normal", "blue"],
      ["Energy", "1.234", "kWh", "Normal", "navy"],
      ["Frequency", "50.00", "Hz", "Normal", "blue"],
      ["Power factor", "0.91", "", "Normal", "navy"],
    ]
  );
});

test("missing and invalid measurements remain unavailable rather than becoming zero", () => {
  const sensors = mapBreakerSensors(
    { voltage: null, current: "", power: false, energy_kwh: undefined },
    null,
    true
  );

  assert.deepEqual(
    sensors.slice(0, 4).map(({ value, status }) => [value, status]),
    Array.from({ length: 4 }, () => ["--", "Unavailable"])
  );
});

test("a reported zero remains a real reading and stale readings remain labeled", () => {
  const sensors = mapBreakerSensors({ current: 0 }, null, false, "online");

  assert.deepEqual(
    sensors.slice(0, 2).map(({ value, status }) => [value, status]),
    [
      ["--", "Unavailable"],
      ["0.00", "Stale"],
    ]
  );
});

test("fresh measurements without a healthy sensor status are not labeled normal", () => {
  const sensors = mapBreakerSensors({ voltage: 230, current: 0.4 }, null, true);

  assert.deepEqual(
    sensors.slice(0, 2).map(({ value, status }) => [value, status]),
    [
      ["230.0", "Unverified"],
      ["0.40", "Unverified"],
    ]
  );
});

test("a meter fault overrides stale cached readings and suppresses live measurements", () => {
  const oldLatest = {
    voltage: 230,
    current: 0.4,
    power: 92,
    energy_kwh: 1.2,
    frequency: 50,
    power_factor: 0.9,
    stale: false,
  };
  const sensors = mapBreakerSensors(oldLatest, null, true, "error");

  assert.equal(sensors.length, 6);
  assert.ok(sensors.every((sensor) => sensor.value === "--"));
  assert.ok(sensors.every((sensor) => sensor.status === "Faulted"));
  assert.equal(
    getLiveMeasurementValue(
      { latest: oldLatest, health: { sensor_status: "error" } },
      "current"
    ),
    null
  );
});

test("offline sensor reports are also treated as faults", () => {
  assert.ok(
    mapBreakerSensors({ current: 0.3 }, null, true, "offline").every(
      (sensor) => sensor.status === "Faulted"
    )
  );
});
