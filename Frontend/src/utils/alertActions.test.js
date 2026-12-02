// Runtime validation coverage for: server-persisted alert actions.
import assert from "node:assert/strict";
import test from "node:test";
import {
  persistAlertAction,
  persistAllAlertsRead,
} from "./alertActions.js";

test("read and acknowledgment are persisted separately before refreshing alerts", async () => {
  const calls = [];
  let refreshCount = 0;
  const apiClient = {
    markAlertRead: async (id) => calls.push(["read", id]),
    acknowledgeAlert: async (id) => calls.push(["acknowledge", id]),
  };
  const refreshAlerts = () => {
    refreshCount += 1;
  };

  await persistAlertAction(apiClient, "alert-1", "read", refreshAlerts);
  await persistAlertAction(apiClient, "alert-2", "acknowledge", refreshAlerts);

  assert.deepEqual(calls, [
    ["read", "alert-1"],
    ["acknowledge", "alert-2"],
  ]);
  assert.equal(refreshCount, 2);
});

test("failed alert actions do not refresh or silently change local state", async () => {
  let refreshCount = 0;
  await assert.rejects(
    persistAlertAction(
      {
        markAlertRead: async () => {
          throw new Error("server unavailable");
        },
      },
      "alert-1",
      "read",
      () => {
        refreshCount += 1;
      }
    ),
    /server unavailable/
  );
  assert.equal(refreshCount, 0);
});

test("mark-all-read persists through the server before refreshing the feed", async () => {
  let calls = 0;
  let refreshCount = 0;
  await persistAllAlertsRead(
    {
      markAllAlertsRead: async () => {
        calls += 1;
      },
    },
    () => {
      refreshCount += 1;
    }
  );
  assert.equal(calls, 1);
  assert.equal(refreshCount, 1);
});
