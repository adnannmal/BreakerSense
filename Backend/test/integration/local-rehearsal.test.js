const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startDemo } = require("../../scripts/local-system-demo");
let demo, headers;
before(async () => {
  demo = await startDemo({ port: 0, controlPort: 0 });
  const auth = await fetch(demo.api + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@example.invalid", password: "correct-horse-battery" }) });
  assert.equal(auth.status, 200);
  headers = { Authorization: `Bearer ${(await auth.json()).token}` };
});
after(async () => { if (demo) await demo.close(); });
test("local rehearsal serializes its embedded database and preserves panel identities during concurrent polling", async () => {
  assert.equal(process.env.PG_POOL_MAX, "1");
  for (let round = 0; round < 8; round++) {
    const results = await Promise.all(["/api/panels", "/api/controllers/local-demo", "/api/breakers/local-demo-ch2", "/alerts/preferences"].map(async url => {
      const response = await fetch(demo.api + url, { headers });
      assert.equal(response.status, 200);
      return response.json();
    }));
    assert.equal(results[0].panels.length, 1);
    assert.equal(results[0].panels[0].name, "Local rehearsal — simulated");
    assert.deepEqual(results[0].panels[0].breakers.map(b => b.breaker_id), ["local-demo", "local-demo-ch2"]);
    assert.equal(results[2].breaker_id, "local-demo-ch2");
  }
});
test("simulation controls accept their own browser origin, refuse foreign origins and never change the other channel", async () => {
  const opts = { method: "POST", headers: { "Content-Type": "application/json", Origin: demo.control }, body: JSON.stringify({ action: "trip", channel: 2 }) };
  assert.equal((await fetch(demo.control + "/scenario", opts)).status, 200);
  assert.equal((await fetch(demo.control + "/scenario", { ...opts, headers: { ...opts.headers, Origin: "https://example.invalid" } })).status, 403);
  const state = await (await fetch(demo.control + "/state")).json();
  assert.equal(state.simulation, true);
  assert.deepEqual(state.output, [false, false]);
  assert.deepEqual(state.latched, [false, true]);
});
