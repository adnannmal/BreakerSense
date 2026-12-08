// Runtime validation coverage for: authenticated API requests and error handling.
import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "./api.js";

function response(status, body = "") {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  };
}

function createClient(fetchImpl, onSessionExpired = () => {}) {
  return createApiClient({
    baseUrl: "https://api.test",
    fetchImpl,
    getToken: () => "test-session-token",
    onSessionExpired,
  });
}

test("breaker and controller deletion use their authenticated resource routes", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url, options });
    return response(204);
  });

  await client.deleteBreaker("circuit/a");
  await client.deleteDevice("esp32 one");

  assert.deepEqual(
    requests.map(({ url, options }) => [url, options.method]),
    [
      ["https://api.test/api/breakers/circuit%2Fa", "DELETE"],
      ["https://api.test/api/devices/esp32%20one", "DELETE"],
    ]
  );
  for (const { options } of requests) {
    assert.equal(options.headers.Authorization, "Bearer test-session-token");
    assert.equal(options.headers["Content-Type"], "application/json");
  }
});

test("controller lookup uses its authenticated, encoded resource route", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url, options });
    return response(200, JSON.stringify({
      controller_id: "esp32 / demo",
      firmware_version: "pzem-v1-dual-demo-8",
    }));
  });

  const controller = await client.getController("esp32 / demo");

  assert.equal(controller.firmware_version, "pzem-v1-dual-demo-8");
  assert.equal(
    requests[0].url,
    "https://api.test/api/controllers/esp32%20%2F%20demo"
  );
  assert.equal(
    requests[0].options.headers.Authorization,
    "Bearer test-session-token"
  );
});

test("breaker event and protection reads use authenticated breaker routes", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url, options });
    return response(200, JSON.stringify({ events: [] }));
  });

  await client.getBreakerEvents("breaker/a", { limit: 10, type: "FAULT_TRIPPED" });
  await client.getProtectionConfig("breaker/a");

  assert.deepEqual(
    requests.map(({ url }) => url),
    [
      "https://api.test/api/breakers/breaker%2Fa/events?limit=10&type=FAULT_TRIPPED",
      "https://api.test/api/breakers/breaker%2Fa/protection-config",
    ]
  );
  assert.ok(requests.every(
    ({ options }) => options.headers.Authorization === "Bearer test-session-token"
  ));
});

test("email preference APIs use the /alerts contract and preserve queued status", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url, options });
    return response(202, JSON.stringify({ status: "QUEUED" }));
  });

  await client.setEmailRecipient("owner@example.test");
  await client.verifyEmailRecipient("AB12CD34");
  await client.resendEmailVerification();
  await client.removeEmailRecipient();
  const testEmail = await client.queueTestEmail();
  await client.getEmailDeliveries(5);

  assert.equal(testEmail.status, "QUEUED");
  assert.deepEqual(
    requests.map(({ url, options }) => [url, options.method]),
    [
      ["https://api.test/alerts/preferences/email", "PUT"],
      ["https://api.test/alerts/preferences/email/verify", "POST"],
      ["https://api.test/alerts/preferences/email/resend", "POST"],
      ["https://api.test/alerts/preferences/email", "DELETE"],
      ["https://api.test/alerts/preferences/email/test", "POST"],
      ["https://api.test/alerts/email-deliveries?limit=5", undefined],
    ]
  );
  assert.equal(requests[0].options.body, JSON.stringify({ address: "owner@example.test" }));
  assert.equal(requests[1].options.body, JSON.stringify({ code: "AB12CD34" }));
  assert.ok(requests.every(
    ({ options }) => options.headers.Authorization === "Bearer test-session-token"
  ));
});

test("API error responses are explicit and only authenticated 401 expires the session", async () => {
  const sessionExpiryCount = { value: 0 };
  const responses = [
    response(401, JSON.stringify({ error: "expired" })),
    response(403, JSON.stringify({ error: "forbidden" })),
    response(404, JSON.stringify({ error: "missing" })),
    response(500, JSON.stringify({ error: "backend failure" })),
  ];
  const client = createClient(
    async () => responses.shift(),
    () => {
      sessionExpiryCount.value += 1;
    }
  );

  await assert.rejects(client.getDevices(), /session has expired or is invalid/i);
  assert.equal(sessionExpiryCount.value, 1);
  await assert.rejects(client.getDevices(), /do not have permission/i);
  assert.equal(sessionExpiryCount.value, 1);
  await assert.rejects(client.getDevices(), /resource was not found/i);
  await assert.rejects(client.getDevices(), /backend failure/i);
});

test("network errors do not expire the session and successful empty responses are accepted", async () => {
  let sessionExpiryCount = 0;
  const networkClient = createClient(
    async () => {
      throw new TypeError("fetch failed");
    },
    () => {
      sessionExpiryCount += 1;
    }
  );
  await assert.rejects(networkClient.getDevices(), /Could not reach the server/);
  assert.equal(sessionExpiryCount, 0);

  const emptyResponseClient = createClient(async () => response(204));
  assert.deepEqual(await emptyResponseClient.deleteBreaker("circuit-1"), {});
});

test("alert read, acknowledgment, and preference changes persist through authenticated API calls", async () => {
  const requests = [];
  const client = createClient(async (url, options) => {
    requests.push({ url, options });
    return response(200, "{}");
  });

  await client.markAlertRead("alert/1");
  await client.acknowledgeAlert("alert/1");
  await client.markAllAlertsRead();
  await client.updateNotificationPreferences({ in_app_enabled: false });

  assert.deepEqual(
    requests.map(({ url, options }) => [url, options.method]),
    [
      ["https://api.test/alerts/alert%2F1/read", "PUT"],
      ["https://api.test/alerts/alert%2F1/acknowledge", "PUT"],
      ["https://api.test/alerts/read-all", "PUT"],
      ["https://api.test/alerts/preferences", "PUT"],
    ]
  );
  assert.equal(requests[3].options.body, JSON.stringify({ in_app_enabled: false }));
  assert.ok(requests.every(
    ({ options }) => options.headers.Authorization === "Bearer test-session-token"
  ));
});
