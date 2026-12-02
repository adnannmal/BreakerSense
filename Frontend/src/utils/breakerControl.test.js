// Runtime validation coverage for: safe remote breaker control gating.
import assert from "node:assert/strict";
import test from "node:test";
import { isBreakerControlDisabled, getControllerControlSupport, breakerCommandTarget } from "./breakerControl.js";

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


test("all known dual demo versions support two channels; unknown images cannot enable ON", () => {
  for (const version of ["pzem-v1-dual-demo-6", "pzem-v1-dual-demo-7", "pzem-v1-dual-demo-8"]) {
    for (const channel of [1, 2]) {
      assert.deepEqual(getControllerControlSupport({controller_id: "a", firmware_version: version}, "a", channel),
        {channelSupported: true, onSupported: true, boundedDemo: true});
    }
  }
  for (const version of ["pzem-v1-dual-6-wifi-probe", "pzem-v1-dual-demo-9", "", undefined]) {
    assert.equal(getControllerControlSupport({controller_id: "a", firmware_version: version}, "a", 2).onSupported, false);
  }
  assert.equal(getControllerControlSupport({controller_id: "other", firmware_version: "pzem-v1-dual-demo-7"}, "a", 2).onSupported, false);
  assert.equal(getControllerControlSupport({controller_id: "a", firmware_version: "pzem-v1-dual-demo-7"}, "a", 3).onSupported, false);
});

test("a pending ON can be superseded by OFF even while controller telemetry is unavailable", () => {
  assert.equal(breakerCommandTarget("OFF", "ON"), "OFF");
  assert.equal(isBreakerControlDisabled({...safeOffState, commandPending: true, pendingAction: "ON",
    deviceConnected: false, readingFresh: false, sensorFault: true, onFirmwareSupported: false,
    commandListLoading: true, commandListError: "offline"}), false);
});
