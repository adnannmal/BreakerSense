// Exercise onboarding against the current migrations and real local SQL harness.
const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../test-support/harness");
let h, owner, stranger, key;
const id = "onboarding-controller";
before(async () => {
  h = await startHarness();
  owner = await h.registerUser();
  stranger = await h.registerUser();
});
after(async () => h && h.close());
test("registration keeps the label, returns a one-time key, and starts OFF", async () => {
  const r = await h.request("POST", "/api/devices", { token: owner.token, body: {
    device_id: id, channel: " Panel A / Circuit 1 ", capacity_amps: 20, status: "ON",
  } });
  assert.equal(r.status, 201);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.body.channel, "Panel A / Circuit 1");
  assert.equal(r.body.status, "OFF");
  assert.match(r.body.api_key, /^bk_[a-f0-9]{64}$/);
  key = r.body.api_key;
  const list = await h.request("GET", "/api/devices", { token: owner.token });
  assert.equal(list.body[0].channel, r.body.channel);
  assert.equal(list.body[0].last_seen_at, null);
  assert.equal(list.body[0].api_key, undefined);
  assert.equal(list.body[0].api_key_hash, undefined);
});
test("only the owner may assign labels; physical channel mapping stays intact", async () => {
  const request = token => h.request("PATCH", `/api/devices/${id}/channel`, {
    token, body: { channel: " Kitchen " },
  });
  assert.equal((await request(stranger.token)).status, 404);
  assert.equal((await request()).status, 401);
  const r = await request(owner.token);
  assert.equal(r.status, 200);
  assert.equal(r.body.channel, "Kitchen");
  const [breaker] = await h.q("SELECT controller_id, channel_number FROM breakers WHERE breaker_id=$1", [id]);
  assert.deepEqual(breaker, { controller_id: id, channel_number: 1 });
  const dash = await h.request("GET", `/api/dashboard/${id}`, { token: owner.token });
  assert.equal(dash.status, 200);
  assert.equal(dash.body.device.channel, "Kitchen");
});
test("labels may be cleared without removing the controller", async () => {
  for (const channel of [null, "   "]) {
    const r = await h.request("PATCH", `/api/devices/${id}/channel`, { token: owner.token, body: { channel } });
    assert.equal(r.status, 200);
    assert.equal(r.body.channel, null);
  }
});
test("invalid channel labels are rejected on registration and update", async () => {
  for (const channel of [42, {}, "x".repeat(81)]) {
    assert.equal((await h.request("PATCH", `/api/devices/${id}/channel`, {
      token: owner.token, body: { channel },
    })).status, 400);
    assert.equal((await h.request("POST", "/api/devices", {
      token: owner.token, body: { device_id: "bad-label", channel },
    })).status, 400);
  }
  assert.equal((await h.request("PATCH", `/api/devices/${id}/channel`, {
    token: owner.token, body: {},
  })).status, 400);
});
test("V1 status-only telemetry verifies contact without fabricating measurements", async () => {
  const r = await h.telemetry(key, { controller_id: id, sequence: 1,
    channels: [{ channel_index: 1, sensor_ok: false, reported_output_state: "OFF" }],
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.channels[0].result, "STATUS_ONLY");
  const dash = await h.request("GET", `/api/dashboard/${id}`, { token: owner.token });
  assert.equal(dash.status, 200);
  assert.ok(dash.body.device.last_seen_at);
  assert.equal(dash.body.latest, null);
});
test("key rotation clears old contact and rejects the old firmware key", async () => {
  const r = await h.request("POST", `/api/devices/${id}/rotate-key`, { token: owner.token });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.match(r.body.api_key, /^bk_[a-f0-9]{64}$/);
  const [device] = await h.q("SELECT last_seen_at FROM devices WHERE device_id=$1", [id]);
  assert.equal(device.last_seen_at, null);
  const payload = { controller_id: id, sequence: 2,
    channels: [{ channel_index: 1, sensor_ok: false, reported_output_state: "OFF" }],
  };
  assert.equal((await h.telemetry(key, payload)).status, 401);
  assert.equal((await h.telemetry(r.body.api_key, payload)).status, 200);
});
