// Runtime validation coverage for: safe remote breaker control gating.
import assert from "node:assert/strict";
import test from "node:test";
import { isBreakerControlDisabled } from "./breakerControl.js";

const safeOffState = {
  isCommanding: false,
  isDeleting: false,
  commandPending: false,
  commandListLoading: false,
  commandListError: "",
  hasBreaker: true,
  controllerChannelSupported: true,
  status: "OFF",
  deviceConnected: true,
  sensorFault: false,
  readingFresh: true,
};

test("allows ON only for a connected channel with fresh, fault-free telemetry", () => {
  assert.equal(isBreakerControlDisabled(safeOffState), false);
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, deviceConnected: false }),
    true
  );
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, sensorFault: true }),
    true
  );
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, readingFresh: false }),
    true
  );
});

test("keeps tripped, unsupported, pending, and in-flight states locked out", () => {
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, status: "TRIPPED" }),
    true
  );
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      controllerChannelSupported: false,
    }),
    true
  );
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, commandPending: true }),
    true
  );
  assert.equal(isBreakerControlDisabled({ ...safeOffState, isCommanding: true }), true);
  assert.equal(isBreakerControlDisabled({ ...safeOffState, isDeleting: true }), true);
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, commandListError: "offline" }),
    true
  );
});

test("does not block an OFF command solely because telemetry is stale or offline", () => {
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      status: "ON",
      deviceConnected: false,
      readingFresh: false,
    }),
    false
  );
});
