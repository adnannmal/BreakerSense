const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");

let h;
let owner;
let other;
let activeAlertId;
let resolvedAlertId;
let otherAlertId;

async function insertAlert(deviceId, breakerId, { severity = "Medium", resolved = false, createdAt = "2024-01-02T12:00:00Z" } = {}) {
  const [alert] = await h.q(
    `INSERT INTO alerts
       (device_id, breaker_id, metric, title, message, severity, resolved, resolved_at,
        created_at, last_occurrence_at)
     VALUES ($1, $2, 'current', 'Current above threshold', 'Threshold exceeded', $3, $4,
             CASE WHEN $4 THEN $5::timestamptz ELSE NULL END, $5, $5)
     RETURNING id`,
    [deviceId, breakerId, severity, resolved, createdAt]
  );
  return alert.id;
}

before(async () => {
  h = await startHarness();
  owner = await h.registerUser();
  other = await h.registerUser();
  await h.addDevice(owner.token, "alerts-owner", { nickname: "Kitchen" });
  await h.addDevice(other.token, "alerts-other", { nickname: "Garage" });
  await h.q(`UPDATE breakers SET name = 'Kitchen circuit' WHERE breaker_id = 'alerts-owner'`);
  activeAlertId = await insertAlert("alerts-owner", "alerts-owner", { severity: "High" });
  resolvedAlertId = await insertAlert("alerts-owner", "alerts-owner", {
    severity: "Medium",
    resolved: true,
    createdAt: "2024-01-01T12:00:00Z",
  });
  otherAlertId = await insertAlert("alerts-other", "alerts-other", { severity: "High" });
});

after(async () => h && h.close());

test("alert list preserves active default and supports owner-scoped history filters", async () => {
  assert.equal((await h.request("GET", "/alerts")).status, 401);

  const active = await h.request("GET", "/alerts", { token: owner.token });
  assert.equal(active.status, 200);
  assert.deepEqual(active.body.map((alert) => alert.id), [activeAlertId]);
  assert.equal(active.body[0].nickname, "Kitchen");
  assert.equal(active.body[0].breaker_name, "Kitchen circuit");
  assert.equal(active.body[0].is_read, false);
  assert.equal(active.body[0].is_acknowledged, false);
  assert.equal(active.body[0].occurrence_count, 1);

  const all = await h.request("GET", "/alerts?status=all&limit=10", { token: owner.token });
  assert.deepEqual(all.body.map((alert) => alert.id), [activeAlertId, resolvedAlertId]);

  const resolved = await h.request("GET", "/alerts?status=resolved", { token: owner.token });
  assert.deepEqual(resolved.body.map((alert) => alert.id), [resolvedAlertId]);

  const filtered = await h.request(
    "GET",
    "/alerts?status=all&severity=High&from=2024-01-02T00%3A00%3A00Z&to=2024-01-03T00%3A00%3A00Z&breaker_id=alerts-owner",
    { token: owner.token }
  );
  assert.deepEqual(filtered.body.map((alert) => alert.id), [activeAlertId]);

  const dateOnly = await h.request(
    "GET",
    "/alerts?status=all&from=2024-01-02&to=2024-01-02",
    { token: owner.token }
  );
  assert.deepEqual(dateOnly.body.map((alert) => alert.id), [activeAlertId]);

  const page = await h.request("GET", "/alerts?status=all&limit=1&offset=1", { token: owner.token });
  assert.deepEqual(page.body.map((alert) => alert.id), [resolvedAlertId]);

  assert.equal((await h.request("GET", "/alerts?status=unknown", { token: owner.token })).status, 400);
  assert.equal((await h.request("GET", "/alerts?severity=Critical", { token: owner.token })).status, 400);
  assert.equal((await h.request("GET", "/alerts?limit=201", { token: owner.token })).status, 400);
  assert.equal((await h.request("GET", "/alerts?from=not-a-date", { token: owner.token })).status, 400);
});

test("read and acknowledge are per-user, occurrence-scoped, and never resolve an alert", async () => {
  const notOwnerRead = await h.request("PUT", `/alerts/${activeAlertId}/read`, { token: other.token });
  const notOwnerAck = await h.request("PUT", `/alerts/${activeAlertId}/acknowledge`, { token: other.token });
  assert.equal(notOwnerRead.status, 404);
  assert.equal(notOwnerAck.status, 404);
  assert.equal((await h.request("GET", "/alerts/unread-count", { token: other.token })).body.unread_count, 1);

  const initialCount = await h.request("GET", "/alerts/unread-count", { token: owner.token });
  assert.equal(initialCount.body.unread_count, 2);

  const read = await h.request("PUT", `/alerts/${activeAlertId}/read`, { token: owner.token });
  assert.equal(read.status, 200);
  let active = (await h.request("GET", "/alerts", { token: owner.token })).body[0];
  assert.equal(active.is_read, true);
  assert.equal(active.resolved, false);
  assert.equal((await h.request("GET", "/alerts/unread-count", { token: owner.token })).body.unread_count, 1);

  const ack = await h.request("PUT", `/alerts/${activeAlertId}/acknowledge`, { token: owner.token });
  assert.equal(ack.status, 200);
  active = (await h.request("GET", "/alerts", { token: owner.token })).body[0];
  assert.equal(active.is_acknowledged, true);
  assert.equal(active.resolved, false);
  assert.equal((await h.request("PUT", `/alerts/${activeAlertId}/resolve`, { token: owner.token })).status, 404);
  active = (await h.request("GET", "/alerts", { token: owner.token })).body[0];
  assert.equal(active.resolved, false);

  await h.q(`UPDATE alerts SET occurrence_count = 2, last_occurrence_at = NOW() WHERE id = $1`, [activeAlertId]);
  active = (await h.request("GET", "/alerts", { token: owner.token })).body[0];
  assert.equal(active.is_read, false);
  assert.equal(active.is_acknowledged, false);
  assert.equal((await h.request("GET", "/alerts/unread-count", { token: owner.token })).body.unread_count, 2);

  const readAll = await h.request("PUT", "/alerts/read-all", { token: owner.token });
  assert.equal(readAll.status, 200);
  assert.equal(readAll.body.updated, 2);
  assert.equal((await h.request("GET", "/alerts/unread-count", { token: owner.token })).body.unread_count, 0);

  const resolvedStillResolved = await h.q(`SELECT resolved FROM alerts WHERE id = $1`, [resolvedAlertId]);
  assert.equal(resolvedStillResolved[0].resolved, true);
  assert.equal((await h.request("PUT", "/alerts/nope/read", { token: owner.token })).status, 400);
});

test("notification preferences persist by account and report unavailable channels honestly", async () => {
  const defaults = await h.request("GET", "/alerts/preferences", { token: owner.token });
  assert.equal(defaults.status, 200);
  assert.equal(defaults.body.in_app_enabled, true);
  assert.equal(defaults.body.capabilities.in_app, true);
  assert.equal(defaults.body.capabilities.appliance_updates, false);
  assert.equal(defaults.body.capabilities.anomaly_alerts, false);
  assert.equal(defaults.body.capabilities.email, false);

  const saved = await h.request("PUT", "/alerts/preferences", {
    token: owner.token,
    body: { in_app_enabled: false },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.in_app_enabled, false);

  const persisted = await h.request("GET", "/alerts/preferences", { token: owner.token });
  assert.equal(persisted.body.in_app_enabled, false);
  const otherDefaults = await h.request("GET", "/alerts/preferences", { token: other.token });
  assert.equal(otherDefaults.body.in_app_enabled, true);
  assert.equal((await h.request("PUT", "/alerts/preferences", { token: owner.token, body: { in_app_enabled: "false" } })).status, 400);
  assert.equal((await h.request("PUT", "/alerts/preferences", {
    token: owner.token,
    body: { in_app_enabled: true, email_enabled: true },
  })).status, 400);

  const otherAlerts = await h.request("GET", "/alerts?status=all", { token: other.token });
  assert.deepEqual(otherAlerts.body.map((alert) => alert.id), [otherAlertId]);
});

test("telemetry-generated alerts appear once and read state survives a new login token", async () => {
  const deviceId = "alerts-ingest";
  const apiKey = await h.addDevice(owner.token, deviceId, { capacity_amps: 10 });
  try {
    for (const current of [1, 2, 3, 15, 16, 17]) {
      await h.sendReading(apiKey, {
        device_id: deviceId,
        voltage: 120,
        current,
        power: 120 * current,
      });
    }

    const generated = await h.request("GET", `/alerts?breaker_id=${deviceId}`, { token: owner.token });
    assert.equal(generated.status, 200);
    assert.equal(generated.body.length, 1);
    assert.equal(generated.body[0].metric, "current");
    assert.equal(generated.body[0].resolved, false);

    const alertId = generated.body[0].id;
    await h.request("PUT", `/alerts/${alertId}/read`, { token: owner.token });
    const newLogin = await h.request("POST", "/api/auth/login", {
      body: { email: owner.email, password: "correct-horse-battery" },
    });
    assert.equal(newLogin.status, 200);

    const afterLogin = await h.request("GET", `/alerts?breaker_id=${deviceId}`, {
      token: newLogin.body.token,
    });
    assert.equal(afterLogin.body.length, 1);
    assert.equal(afterLogin.body[0].id, alertId);
    assert.equal(afterLogin.body[0].is_read, true);
    assert.equal(afterLogin.body[0].resolved, false);
    const [persistedAlert] = await h.q(
      `SELECT COUNT(*)::int AS count FROM alerts WHERE breaker_id = $1 AND resolved = FALSE`,
      [deviceId]
    );
    assert.equal(persistedAlert.count, 1);
  } finally {
    await h.q(`DELETE FROM devices WHERE device_id = $1`, [deviceId]);
  }
});
