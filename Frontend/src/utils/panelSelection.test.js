// Runtime validation coverage for: panel and breaker selection changes.
import assert from "node:assert/strict";
import test from "node:test";
import { resolvePanelSelection } from "./panelSelection.js";

const hierarchy = {
  unassigned_breakers: [
    { breaker_id: "unassigned-1", controller_id: "controller-1" },
  ],
  panels: [
    {
      panel_id: "panel-a",
      breakers: [
        { breaker_id: "breaker-a1", controller_id: "controller-1", panel_id: "panel-a" },
        { breaker_id: "breaker-a2", controller_id: "controller-2", panel_id: "panel-a" },
      ],
    },
    {
      panel_id: "panel-b",
      breakers: [
        { breaker_id: "breaker-b1", controller_id: "controller-3", panel_id: "panel-b" },
      ],
    },
  ],
};

test("initial query selection follows the requested logical breaker and panel", () => {
  assert.deepEqual(
    resolvePanelSelection({
      hierarchy,
      initialSelection: { panelId: "panel-a", breakerId: "breaker-b1" },
    }),
    { panelId: "panel-b", breakerId: "breaker-b1", initialized: true }
  );
});

test("exact channel selection takes precedence over its shared controller ID", () => {
  const sharedControllerHierarchy = {
    unassigned_breakers: [],
    panels: [
      {
        panel_id: "panel-a",
        breakers: [
          { breaker_id: "channel-1", controller_id: "shared-controller", panel_id: "panel-a" },
          { breaker_id: "channel-2", controller_id: "shared-controller", panel_id: "panel-a" },
        ],
      },
    ],
  };

  assert.deepEqual(
    resolvePanelSelection({
      hierarchy: sharedControllerHierarchy,
      initialSelection: {
        panelId: "panel-a",
        controllerId: "shared-controller",
        breakerId: "channel-2",
      },
    }),
    { panelId: "panel-a", breakerId: "channel-2", initialized: true }
  );
});

test("does not substitute another channel when the requested breaker is unknown", () => {
  assert.deepEqual(
    resolvePanelSelection({
      hierarchy,
      initialSelection: {
        panelId: "panel-a",
        controllerId: "controller-1",
        breakerId: "missing-breaker",
      },
    }),
    { panelId: "panel-a", breakerId: "", initialized: true }
  );
});

test("changing panels selects a breaker only from the newly selected panel", () => {
  assert.deepEqual(
    resolvePanelSelection({
      hierarchy,
      selection: { panelId: "panel-b" },
      currentSelection: { panelId: "panel-a", breakerId: "breaker-a2" },
      initialized: true,
    }),
    { panelId: "panel-b", breakerId: "breaker-b1", initialized: true }
  );
});

test("refresh preserves a selected breaker when it moves between panels", () => {
  const movedHierarchy = {
    ...hierarchy,
    panels: [
      {
        ...hierarchy.panels[0],
        breakers: [hierarchy.panels[0].breakers[0]],
      },
      {
        panel_id: "panel-b",
        breakers: [
          ...hierarchy.panels[1].breakers,
          { breaker_id: "breaker-a2", controller_id: "controller-2", panel_id: "panel-b" },
        ],
      },
    ],
  };

  assert.deepEqual(
    resolvePanelSelection({
      hierarchy: movedHierarchy,
      currentSelection: { panelId: "panel-a", breakerId: "breaker-a2" },
      initialized: true,
    }),
    { panelId: "panel-b", breakerId: "breaker-a2", initialized: true }
  );
});

test("refresh follows the selected breaker when it becomes unassigned", () => {
  const unassignedHierarchy = {
    ...hierarchy,
    unassigned_breakers: [
      ...hierarchy.unassigned_breakers,
      { breaker_id: "breaker-a2", controller_id: "controller-2" },
    ],
    panels: [
      {
        ...hierarchy.panels[0],
        breakers: [hierarchy.panels[0].breakers[0]],
      },
      hierarchy.panels[1],
    ],
  };

  assert.deepEqual(
    resolvePanelSelection({
      hierarchy: unassignedHierarchy,
      currentSelection: { panelId: "panel-a", breakerId: "breaker-a2" },
      initialized: true,
    }),
    { panelId: null, breakerId: "breaker-a2", initialized: true }
  );
});

test("refresh honors a selected breaker that became unassigned", () => {
  const unassignedHierarchy = {
    ...hierarchy,
    unassigned_breakers: [
      ...hierarchy.unassigned_breakers,
      { breaker_id: "breaker-a2", controller_id: "controller-2" },
    ],
    panels: [
      {
        ...hierarchy.panels[0],
        breakers: [hierarchy.panels[0].breakers[0]],
      },
      hierarchy.panels[1],
    ],
  };

  assert.deepEqual(
    resolvePanelSelection({
      hierarchy: unassignedHierarchy,
      selection: { panelId: "panel-a", breakerId: "breaker-a2" },
      currentSelection: { panelId: "panel-a", breakerId: "breaker-a2" },
      initialized: true,
    }),
    { panelId: null, breakerId: "breaker-a2", initialized: true }
  );
});

test("deleting the selected breaker chooses a valid remaining breaker", () => {
  assert.deepEqual(
    resolvePanelSelection({
      hierarchy,
      selection: { panelId: "panel-a", breakerId: null },
      currentSelection: { panelId: "panel-a", breakerId: "breaker-a1" },
      initialized: true,
    }),
    { panelId: "panel-a", breakerId: "breaker-a1", initialized: true }
  );
});
