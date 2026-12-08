// Runtime validation coverage for: safe remote breaker control gating.
import assert from "node:assert/strict";
import test from "node:test";
import {
  getBreakerReportedState,
  getControllerControlSupport,
  getBreakerControlTarget,
  isBackendRemoteOnSupported,
  isBreakerControlDisabled,
} from "./breakerControl.js";

const safeOffState = {
  isCommanding: false,
  isDeleting: false,
  pendingCommandAction: null,
  commandListLoading: false,
  commandListError: "",
  hasBreaker: true,
  controllerChannelSupported: true,
  onFirmwareSupported: true,
  status: "OFF",
  deviceConnected: true,
  sensorHealthy: true,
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
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, onFirmwareSupported: false }),
    true
  );
});

test("keeps ON locked out for tripped, unsupported, pending-OFF, or in-flight states", () => {
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      controllerChannelSupported: false,
    }),
    true
  );
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, pendingCommandAction: "OFF" }),
    true
  );
  assert.equal(isBreakerControlDisabled({ ...safeOffState, isCommanding: true }), true);
  assert.equal(isBreakerControlDisabled({ ...safeOffState, isDeleting: true }), true);
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, commandListError: "offline" }),
    true
  );
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, sensorHealthy: false }),
    true
  );
});

test("keeps OFF available when controller, sensor, telemetry, or state is uncertain", () => {
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      status: "ON",
      deviceConnected: false,
      sensorHealthy: false,
      sensorFault: true,
      readingFresh: false,
    }),
    false
  );
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      status: "UNKNOWN",
      controllerChannelSupported: false,
      commandListLoading: true,
      commandListError: "offline",
    }),
    false
  );
  assert.equal(
    isBreakerControlDisabled({ ...safeOffState, status: "TRIPPED" }),
    false
  );
});

test("an OFF request supersedes a pending ON request", () => {
  assert.equal(getBreakerControlTarget("OFF", "ON"), "OFF");
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      pendingCommandAction: "ON",
    }),
    false
  );
});

test("unknown states never produce an ON target", () => {
  assert.equal(getBreakerControlTarget("UNKNOWN", null), "OFF");
  assert.equal(getBreakerControlTarget("TRIPPED", null), "OFF");
});

test("backend TRIPPED state takes precedence over reported output OFF", () => {
  assert.equal(
    getBreakerReportedState({
      control_status: { state: "TRIPPED" },
      reported_contactor_state: "OFF",
    }),
    "TRIPPED"
  );
  assert.equal(
    getBreakerReportedState({
      control_status: { state: "UNKNOWN" },
      reported_contactor_state: "ON",
    }),
    "ON"
  );
  assert.equal(getBreakerReportedState({ control_status: { state: "UNKNOWN" } }), "UNKNOWN");
});

test("backend remote ON capability fails closed for null or false but preserves legacy absence", () => {
  assert.equal(isBackendRemoteOnSupported({ remote_on_off: true }), true);
  assert.equal(isBackendRemoteOnSupported({ remote_on_off: false }), false);
  assert.equal(isBackendRemoteOnSupported({ remote_on_off: null }), false);
  assert.equal(isBackendRemoteOnSupported({}), true);
});

test("only verified dual-demo firmware permits ON on channels one and two", () => {
  for (const firmwareVersion of [
    "pzem-v1-dual-demo-6",
    "pzem-v1-dual-demo-7",
    "pzem-v1-dual-demo-8",
  ]) {
    for (const channel of [1, 2]) {
      assert.deepEqual(
        getControllerControlSupport(
          { controller_id: "controller-a", firmware_version: firmwareVersion },
          "controller-a",
          channel
        ),
        {
          channelSupported: true,
          onSupported: true,
          boundedDemo: true,
        }
      );
    }
  }
});

test("unknown firmware, mismatched controller identity, and other channels cannot enable ON", () => {
  for (const firmwareVersion of [
    "0.3.0",
    "pzem-v1-reliable-4",
    "pzem-v1-reliable-5",
    "pzem-v1-dual-demo-9",
    "",
    undefined,
  ]) {
    assert.equal(
      getControllerControlSupport(
        { controller_id: "controller-a", firmware_version: firmwareVersion },
        "controller-a",
        2
      ).onSupported,
      false
    );
  }
  assert.equal(
    getControllerControlSupport(
      { controller_id: "another-controller", firmware_version: "pzem-v1-dual-demo-8" },
      "controller-a",
      2
    ).onSupported,
    false
  );
  assert.equal(
    getControllerControlSupport(
      { controller_id: "controller-a", firmware_version: "pzem-v1-dual-demo-8" },
      "controller-a",
      3
    ).onSupported,
    false
  );
});

test("an unsupported second channel still allows OFF when the backend can queue it", () => {
  const support = getControllerControlSupport(
    { controller_id: "controller-a", firmware_version: "unknown" },
    "controller-a",
    2
  );
  assert.equal(support.channelSupported, false);
  assert.equal(
    isBreakerControlDisabled({
      ...safeOffState,
      controllerChannelSupported: support.channelSupported,
      onFirmwareSupported: support.onSupported,
      status: "ON",
    }),
    false
  );
});
