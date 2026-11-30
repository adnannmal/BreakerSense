import assert from "node:assert/strict";
import test from "node:test";
import { estimateEnergyKwh } from "./energyEstimate.js";

test("estimates energy by integrating the sampled average power", () => {
  const estimate = estimateEnergyKwh({
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-01-01T01:00:00.000Z",
    bucket_seconds: 1800,
    points: [
      { t: "2026-01-01T00:00:00.000Z", value: 1000, samples: 1 },
      { t: "2026-01-01T00:30:00.000Z", value: 2000, samples: 3 },
    ],
  });

  assert.equal(estimate, 1.5);
});

test("clips partial buckets to the selected time range", () => {
  const estimate = estimateEnergyKwh({
    from: "2026-01-01T00:15:00.000Z",
    to: "2026-01-01T00:45:00.000Z",
    bucket_seconds: 3600,
    points: [{ t: "2026-01-01T00:00:00.000Z", value: 2000, samples: 1 }],
  });

  assert.equal(estimate, 1);
});

test("returns null when the range has no valid power samples", () => {
  const estimate = estimateEnergyKwh({
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-01-01T01:00:00.000Z",
    bucket_seconds: 3600,
    points: [
      { t: "2026-01-01T00:00:00.000Z", value: null, samples: 0 },
      { t: "2026-01-01T00:30:00.000Z", value: 1000, samples: 0 },
    ],
  });

  assert.equal(estimate, null);
});
