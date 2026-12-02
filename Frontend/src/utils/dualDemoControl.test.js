import assert from "node:assert/strict";
import test from "node:test";
import {
  DUAL_DEMO_FIRMWARE,
  breakerCommandTarget,
  getControllerControlSupport,
  isBreakerControlDisabled,
} from "./breakerControl.js";

const controller = { controller_id: "demo", firmware_version: DUAL_DEMO_FIRMWARE };
const safe = {
  isCommanding: false, isDeleting: false, commandPending: false,
  commandListLoading: false, commandListError: "", hasBreaker: true,
  controllerChannelSupported: true, onFirmwareSupported: true,
  status: "OFF", deviceConnected: true, sensorFault: false, readingFresh: true,
};

test("only the matching controller's exact bounded firmware enables both ON channels", () => {
  assert.equal(getControllerControlSupport(controller, "demo", 1).onSupported, true);
  assert.equal(getControllerControlSupport(controller, "demo", 2).onSupported, true);
  for (const channel of [0, 3, 8, "2", null]) {
    assert.equal(getControllerControlSupport(controller, "demo", channel).onSupported, false);
  }
  assert.equal(getControllerControlSupport(controller, "other", 2).onSupported, false);
  assert.equal(getControllerControlSupport(null, "demo", 2).channelSupported, false);
  assert.equal(getControllerControlSupport({ ...controller, firmware_version: "pzem-v1-reliable-5-two-pzem" }, "demo", 2).onSupported, false);
  assert.equal(getControllerControlSupport({ ...controller, firmware_version: `${DUAL_DEMO_FIRMWARE}-unknown` }, "demo", 2).onSupported, false);
});

test("unknown or read-only firmware cannot queue ON even with fresh healthy readings", () => {
  assert.equal(isBreakerControlDisabled({ ...safe, onFirmwareSupported: false }), true);
  assert.equal(isBreakerControlDisabled({ ...safe, controllerChannelSupported: false }), true);
  assert.equal(isBreakerControlDisabled(safe), false);
});

test("OFF stays available through metadata/command-list errors and offline or faulted sensors", () => {
  assert.equal(isBreakerControlDisabled({
    ...safe, status: "ON", controllerChannelSupported: false, onFirmwareSupported: false,
    commandListError: "unavailable", commandListLoading: true,
    deviceConnected: false, sensorFault: true, readingFresh: false,
  }), false);
});

test("a pending ON exposes OFF cancellation rather than another ON", () => {
  assert.equal(breakerCommandTarget("OFF", "ON"), "OFF");
  assert.equal(isBreakerControlDisabled({ ...safe, commandPending: true, pendingAction: "ON" }), false);
  assert.equal(isBreakerControlDisabled({ ...safe, status: "ON", commandPending: true, pendingAction: "OFF" }), true);
  assert.equal(breakerCommandTarget("OFF", undefined), "ON");
});
