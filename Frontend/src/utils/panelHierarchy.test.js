import test from "node:test";
import assert from "node:assert/strict";
import { isPanelHierarchy } from "./panelHierarchy.js";
test("panel hierarchy rejects duplicated or missing identities before assigning controls", () => {
  const panel = { panel_id: "1", breakers: [{ breaker_id: "b1" }] };
  assert.equal(isPanelHierarchy({ panels: [panel], unassigned_breakers: [{ breaker_id: "b2" }] }), true);
  assert.equal(isPanelHierarchy({ panels: [panel, { ...panel }], unassigned_breakers: [] }), false);
  assert.equal(isPanelHierarchy({ panels: [panel], unassigned_breakers: [{ breaker_id: "b1" }] }), false);
  assert.equal(isPanelHierarchy({ panels: [{ panel_id: "1", breakers: [{}] }], unassigned_breakers: [] }), false);
  assert.equal(isPanelHierarchy({ panels: [null], unassigned_breakers: [] }), false);
  assert.equal(isPanelHierarchy(null), false);
});
