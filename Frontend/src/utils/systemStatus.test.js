import test from "node:test";
import assert from "node:assert/strict";
import { reportedBreakerState, protectionOnBlock, emailDeliveryLabel, alertKindLabel, mlAllowed } from "./systemStatus.js";
import { getControllerControlSupport, isBreakerControlDisabled } from "./breakerControl.js";

test("fault latch overrides OFF, UNKNOWN and contradictory ON reports", () => {
  for (const state of ["ON", "OFF", "UNKNOWN"]) {
    const breaker = { reported_contactor_state: state, control_status: { state, latched: true } };
    assert.equal(reportedBreakerState(breaker), "TRIPPED");
    assert.match(protectionOnBlock(breaker), /local/);
  }
  assert.equal(reportedBreakerState({ reported_contactor_state: "OFF" }), "OFF");
  assert.equal(reportedBreakerState(null), "UNKNOWN");
});
test("ON blocks while protection settings are pending, rejected, rolled back or status unknown", () => {
  for (const requested_status of ["PENDING", "DELIVERED", "REJECTED", "APPLIED"]) {
    assert.match(protectionOnBlock({ protection_config: { remote_configuration_supported: true, requested_version: 2, requested_status, in_sync: false } }), /latest settings/);
  }
  assert.match(protectionOnBlock({ capabilities: { fault_telemetry: true } }), /unlatched/);
  assert.match(protectionOnBlock({ capabilities: { fault_telemetry: true }, control_status: { fault_status: "CLEAR", latched: false, fault_status_fresh: false } }), /unlatched/);
  assert.equal(protectionOnBlock({ capabilities: { fault_telemetry: true }, control_status: { fault_status: "CLEAR", latched: false } }), "");
  assert.equal(protectionOnBlock({}), "");
});
test("qualified server capabilities must match the controller firmware; unverified remains disabled", () => {
  const controller = { controller_id: "a", firmware_version: "new-profile" };
  const caps = { firmware_version: "new-profile", profile_verified: true, remote_on_off: true };
  assert.equal(getControllerControlSupport(controller, "a", 2, caps).onSupported, true);
  for (const invalid of [{ ...caps, profile_verified: false }, { ...caps, remote_on_off: false }, { ...caps, firmware_version: "other" }]) {
    assert.equal(getControllerControlSupport(controller, "a", 2, invalid).onSupported, false);
  }
  assert.equal(getControllerControlSupport(controller, "other", 2, caps).onSupported, false);
});
test("a protection mismatch blocks only ON; OFF remains available", () => {
  const base = { hasBreaker: true, controllerChannelSupported: true, readingFresh: true, deviceConnected: true, protectionBlocked: true };
  assert.equal(isBreakerControlDisabled({ ...base, status: "OFF" }), true);
  assert.equal(isBreakerControlDisabled({ ...base, status: "ON" }), false);
});
test("email status never implies inbox receipt or real delivery for fake mail", () => {
  assert.match(emailDeliveryLabel({ status: "SENT", provider: "fake" }), /no email sent/);
  assert.match(emailDeliveryLabel({ status: "SENT", provider: "resend" }), /check inbox/);
  assert.equal(emailDeliveryLabel({ status: "PENDING" }), "Queued");
  assert.equal(emailDeliveryLabel({ status: "FAILED" }), "Failed");
  assert.equal(emailDeliveryLabel({ status: "CANCELLED" }), "Cancelled");
});
test("faults and warnings are distinct and transformer identification is disabled", () => {
  assert.match(alertKindLabel({ alert_kind: "FAULT", fault_code: "OVER_POWER" }), /Controller fault · over power/);
  assert.equal(alertKindLabel({ metric: "power" }), "power warning");
  assert.equal(mlAllowed({ capabilities: { measurement_scope: "transformer_assembly_ac_input", ml_inference: "enabled" } }), false);
  assert.equal(mlAllowed({ capabilities: { ml_inference: "experimental" } }), false);
  assert.equal(mlAllowed({ capabilities: { measurement_scope: "appliance_outlet", ml_inference: "enabled" } }), true);
});
