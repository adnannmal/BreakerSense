const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");

let h;
let owner;
let other;

before(async () => {
  h = await startHarness();
  owner = await h.registerUser();
  other = await h.registerUser();
});

after(async () => h && h.close());

test("panels persist, remain owner-scoped, and hold empty or assigned breakers", async () => {
  const created = await h.request("POST", "/api/panels", {
    token: owner.token,
    body: { name: "Main Panel", location: "Utility room" },
  });
  assert.equal(created.status, 201);
  const panelId = created.body.panel_id;
  assert.equal(created.body.name, "Main Panel");
  assert.deepEqual(created.body.breakers, []);

  const duplicate = await h.request("POST", "/api/panels", {
    token: owner.token,
    body: { name: " main panel " },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, "PANEL_NAME_TAKEN");

  const notOwned = await h.request("POST", "/api/devices", {
    token: other.token,
    body: {
      device_id: "panel-foreign",
      panel_id: panelId,
    },
  });
  assert.equal(notOwned.status, 404);
  assert.equal(notOwned.body.code, "PANEL_NOT_FOUND");

  const registered = await h.request("POST", "/api/devices", {
    token: owner.token,
    body: {
      device_id: "panel-ctrl",
      breaker_id: "panel-primary-circuit",
      panel_id: panelId,
      nickname: "Shared controller",
      capacity_amps: 20,
    },
  });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.channel_1_breaker_id, "panel-primary-circuit");
  assert.notEqual(registered.body.channel_1_breaker_id, registered.body.device_id);

  const secondCircuit = await h.addBreaker(
    owner.token,
    "panel-ctrl",
    "panel-second-circuit",
    2,
    { name: "Workshop lights", panel_id: panelId }
  );
  assert.equal(secondCircuit.panel_id, panelId);
  const duplicateChannel = await h.request(
    "POST",
    "/api/controllers/panel-ctrl/breakers",
    {
      token: owner.token,
      body: { breaker_id: "another-circuit", channel_number: 2, panel_id: panelId },
    }
  );
  assert.equal(duplicateChannel.status, 409);
  assert.equal(duplicateChannel.body.error.code, "CHANNEL_IN_USE");

  const listed = await h.request("GET", "/api/panels", { token: owner.token });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.panels[0].breakers.length, 2);
  assert.deepEqual(
    listed.body.panels[0].breakers.map((breaker) => [
      breaker.breaker_id,
      breaker.controller_id,
      breaker.channel_number,
      breaker.panel_id,
    ]),
    [
      ["panel-primary-circuit", "panel-ctrl", 1, panelId],
      ["panel-second-circuit", "panel-ctrl", 2, panelId],
    ]
  );
  const otherList = await h.request("GET", "/api/panels", { token: other.token });
  assert.deepEqual(otherList.body, { panels: [], unassigned_breakers: [] });
});

test("moving or deleting a panel preserves its breakers, channel mapping, and history", async () => {
  const first = await h.request("POST", "/api/panels", {
    token: owner.token,
    body: { name: "First panel" },
  });
  const second = await h.request("POST", "/api/panels", {
    token: owner.token,
    body: { name: "Second panel" },
  });
  const key = await h.addDevice(owner.token, "panel-move-controller");
  const breaker = await h.addBreaker(
    owner.token,
    "panel-move-controller",
    "panel-move-circuit",
    2,
    { panel_id: first.body.panel_id }
  );
  const telemetry = await h.telemetry(key, {
    controller_id: "panel-move-controller",
    sequence: 1,
    channels: [{
      channel_index: 2,
      voltage_v: 120,
      current_a: 0.25,
      power_w: 30,
      energy_kwh: 0.01,
      frequency_hz: 60,
      power_factor: 1,
      sensor_ok: true,
    }],
  });
  assert.equal(telemetry.body.channels[0].result, "STORED");
  const historyBefore = await h.request(
    "GET",
    "/api/breakers/panel-move-circuit/readings",
    { token: owner.token }
  );
  assert.equal(historyBefore.body.count, 1);

  const move = await h.request("PATCH", `/api/breakers/${breaker.breaker_id}`, {
    token: owner.token,
    body: { panel_id: second.body.panel_id },
  });
  assert.equal(move.status, 200);
  assert.equal(move.body.panel_id, second.body.panel_id);

  const otherPanel = await h.request("POST", "/api/panels", {
    token: other.token,
    body: { name: "Other panel" },
  });
  const forbiddenMove = await h.request("PATCH", `/api/breakers/${breaker.breaker_id}`, {
    token: owner.token,
    body: { panel_id: otherPanel.body.panel_id },
  });
  assert.equal(forbiddenMove.status, 404);
  assert.equal(
    (await h.request("GET", `/api/breakers/${breaker.breaker_id}`, { token: owner.token })).body.panel_id,
    second.body.panel_id
  );

  const deleted = await h.request("DELETE", `/api/panels/${second.body.panel_id}`, {
    token: owner.token,
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.body.breakers_unassigned, ["panel-move-circuit"]);
  const breakerAfterDelete = await h.request("GET", `/api/breakers/${breaker.breaker_id}`, {
    token: owner.token,
  });
  assert.equal(breakerAfterDelete.status, 200);
  assert.equal(breakerAfterDelete.body.panel_id, null);
  assert.equal(breakerAfterDelete.body.controller_id, "panel-move-controller");
  assert.equal(breakerAfterDelete.body.channel_number, 2);
  const historyAfter = await h.request(
    "GET",
    "/api/breakers/panel-move-circuit/readings",
    { token: owner.token }
  );
  assert.equal(historyAfter.body.count, 1);
});

test("legacy one-channel IDs and new controller/logical-breaker IDs both work", async () => {
  const legacyKey = await h.addDevice(owner.token, "legacy-panel-demo");
  const legacy = await h.request("GET", "/api/breakers/legacy-panel-demo", {
    token: owner.token,
  });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.body.breaker_id, legacy.body.controller_id);
  assert.equal(legacy.body.panel_id, null);

  const separateKey = await h.addDevice(owner.token, "new-panel-demo", {
    breaker_id: "new-panel-demo-circuit",
  });
  const telemetry = await h.telemetry(separateKey, {
    controller_id: "new-panel-demo",
    sequence: 1,
    channels: [{
      channel_index: 1,
      voltage_v: 120,
      current_a: 0.5,
      power_w: 60,
      energy_kwh: 0.01,
      frequency_hz: 60,
      power_factor: 1,
      sensor_ok: true,
      reported_output_state: "OFF",
    }],
  });
  assert.equal(telemetry.status, 200);
  assert.equal(telemetry.body.channels[0].breaker_id, "new-panel-demo-circuit");

  const dashboard = await h.request("GET", "/api/dashboard/new-panel-demo", {
    token: owner.token,
  });
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.device.breaker_id, "new-panel-demo-circuit");
  assert.equal(dashboard.body.latest.power, 60);

  const crossOwner = await h.request("GET", "/api/breakers/new-panel-demo-circuit", {
    token: other.token,
  });
  assert.equal(crossOwner.status, 404);
  assert.ok(legacyKey);
});
