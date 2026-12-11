const API_URL = import.meta.env?.VITE_API_URL;

export function createApiClient({
  baseUrl = API_URL,
  fetchImpl = (...args) => globalThis.fetch(...args),
  getToken = () => globalThis.sessionStorage?.getItem("token") || "",
  onSessionExpired = () =>
    globalThis.window?.dispatchEvent(new Event("breakersense:session-expired")),
} = {}) {
  function authHeaders() {
    return {
      Authorization: `Bearer ${getToken()}`,
    };
  }

  async function request(path, options = {}) {
    if (!baseUrl) {
      throw new Error("VITE_API_URL is not configured");
    }

    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          ...options.headers,
        },
      });
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error(
          "Could not reach the server. Check your connection and try again.",
          { cause: error }
        );
      }
      throw error;
    }

    const responseBody = await response.text();
    let data = {};
    if (responseBody.trim()) {
      try {
        data = JSON.parse(responseBody);
      } catch (error) {
        if (response.ok) {
          throw new Error("The server returned an invalid response.", { cause: error });
        }
      }
    }

    if (!response.ok) {
      const apiMessage =
        typeof data.error === "string" ? data.error : data.error?.message;
      if (response.status === 401) {
        if (options.headers?.Authorization) onSessionExpired();
        throw new Error("Your session has expired or is invalid. Sign in again and retry.");
      }
      if (response.status === 403 && data.error?.code === "PASSWORD_INCORRECT") {
        throw new Error(apiMessage || "Your current password is incorrect.");
      }
      if (response.status === 403) {
        throw new Error("You do not have permission to access this resource.");
      }
      if (response.status === 404) {
        throw new Error(
          "This resource was not found or was already removed. Refresh the list and try again."
        );
      }
      const error = new Error(apiMessage || `Request failed with status ${response.status}.`);
      error.status = response.status;
      error.code = data.code || data.error?.code;
      throw error;
    }

    return data;
  }

  return {
  register: (email, password) =>
    request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  login: (email, password) =>
    request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  forgotPassword: (email) =>
    request("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token, password) =>
    request("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    }),

  getDevices: () =>
    request("/api/devices", {
      headers: authHeaders(),
    }),

  getReadings: () =>
    request("/readings", {
      headers: authHeaders(),
    }),
  getDashboard: (deviceId) =>
    request(`/api/dashboard/${encodeURIComponent(deviceId)}?hours=6`, {
      headers: authHeaders(),
    }),

  getBreakers: (controllerId) => {
    const query = controllerId
      ? `?controller_id=${encodeURIComponent(controllerId)}`
      : "";
    return request(`/api/breakers${query}`, {
      headers: authHeaders(),
    });
  },

  getController: (controllerId) =>
    request(`/api/controllers/${encodeURIComponent(controllerId)}`, {
      headers: authHeaders(),
    }),

  getPanels: () =>
    request("/api/panels", {
      headers: authHeaders(),
    }),

  createPanel: (panel) =>
    request("/api/panels", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(panel),
    }),

  updatePanel: (panelId, panel) =>
    request(`/api/panels/${encodeURIComponent(panelId)}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(panel),
    }),

  deletePanel: (panelId) =>
    request(`/api/panels/${encodeURIComponent(panelId)}`, {
      method: "DELETE",
      headers: authHeaders(),
    }),

  addLogicalBreaker: (controllerId, breaker) =>
    request(`/api/controllers/${encodeURIComponent(controllerId)}/breakers`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(breaker),
    }),

  getBreaker: (breakerId, options = {}) =>
    request(`/api/breakers/${encodeURIComponent(breakerId)}`, {
      headers: authHeaders(),
      signal: options.signal,
    }),

  updateBreaker: (breakerId, settings) =>
    request(`/api/breakers/${encodeURIComponent(breakerId)}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(settings),
    }),

  getMlModelStatus: () =>
    request("/api/ml/model-status", {
      headers: authHeaders(),
    }),

  getMlCurrentGuess: (breakerId) =>
    request(`/api/ml/breakers/${encodeURIComponent(breakerId)}/current-guess`, {
      headers: authHeaders(),
    }),

  getMlPrediction: (breakerId, minutes = 3) => {
    const query = new URLSearchParams({ minutes: String(minutes) });
    return request(
      `/api/ml/breakers/${encodeURIComponent(breakerId)}/prediction?${query}`,
      {
        headers: authHeaders(),
      }
    );
  },

  getMlSessions: (breakerId) => {
    const query = new URLSearchParams({ breaker_id: breakerId });
    return request(`/api/ml/sessions?${query}`, {
      headers: authHeaders(),
    });
  },

  getMlSession: (sessionId) =>
    request(`/api/ml/sessions/${encodeURIComponent(sessionId)}`, {
      headers: authHeaders(),
    }),

  createMlSession: (session) =>
    request("/api/ml/sessions", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(session),
    }),

  stopMlSession: (sessionId) =>
    request(`/api/ml/sessions/${encodeURIComponent(sessionId)}/stop`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({}),
    }),

  discardMlSession: (sessionId) =>
    request(`/api/ml/sessions/${encodeURIComponent(sessionId)}/discard`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({}),
    }),

  getMlDatasetSummary: () =>
    request("/api/ml/dataset/summary", {
      headers: authHeaders(),
    }),

  getMeasurements: (breakerId, metric, from, to) => {
    const query = new URLSearchParams({
      metric,
      from,
      to,
      resolution: "auto",
    });
    return request(
      `/api/breakers/${encodeURIComponent(breakerId)}/measurements?${query}`,
      {
        headers: authHeaders(),
      }
    );
  },

  deleteBreaker: (breakerId) =>
    request(`/api/breakers/${encodeURIComponent(breakerId)}`, {
      method: "DELETE",
      headers: authHeaders(),
    }),

  commandDevice: (deviceId, status) =>
    request(`/api/devices/${encodeURIComponent(deviceId)}/command`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ status }),
    }),

  commandBreaker: (breakerId, action) =>
    request(`/api/breakers/${encodeURIComponent(breakerId)}/commands`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ action }),
    }),

  getBreakerCommands: (breakerId, limit = 20) =>
    request(
      `/api/breakers/${encodeURIComponent(breakerId)}/commands?limit=${encodeURIComponent(limit)}`,
      {
        headers: authHeaders(),
      }
    ),

  getAlerts: (filters = {}, options = {}) => {
    const query = new URLSearchParams(
      Object.entries(filters)
        .filter(([, value]) => value !== undefined && value !== null && value !== "")
        .map(([key, value]) => [key, String(value)])
    );
    const queryString = query.toString();
    return request(`/alerts${queryString ? `?${queryString}` : ""}`, {
      headers: authHeaders(),
      signal: options.signal,
    });
  },

  getUnreadAlertCount: (options = {}) =>
    request("/alerts/unread-count", {
      headers: authHeaders(),
      signal: options.signal,
    }),

  markAlertRead: (alertId) =>
    request(`/alerts/${encodeURIComponent(alertId)}/read`, {
      method: "PUT",
      headers: authHeaders(),
    }),

  markAllAlertsRead: () =>
    request("/alerts/read-all", {
      method: "PUT",
      headers: authHeaders(),
    }),

  acknowledgeAlert: (alertId) =>
    request(`/alerts/${encodeURIComponent(alertId)}/acknowledge`, {
      method: "PUT",
      headers: authHeaders(),
    }),

  getNotificationPreferences: (options = {}) =>
    request("/alerts/preferences", {
      headers: authHeaders(),
      signal: options.signal,
    }),

  updateNotificationPreferences: (preferences) =>
    request("/alerts/preferences", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify(preferences),
    }),

  setEmailRecipient: (address) => request("/alerts/preferences/email", {
    method: "PUT", headers: authHeaders(), body: JSON.stringify({ address }),
  }),
  verifyEmailRecipient: (code) => request("/alerts/preferences/email/verify", {
    method: "POST", headers: authHeaders(), body: JSON.stringify({ code }),
  }),
  resendEmailVerification: () => request("/alerts/preferences/email/resend", {
    method: "POST", headers: authHeaders(),
  }),
  removeEmailRecipient: () => request("/alerts/preferences/email", {
    method: "DELETE", headers: authHeaders(),
  }),
  sendTestEmail: () => request("/alerts/preferences/email/test", {
    method: "POST", headers: authHeaders(),
  }),
  getEmailDeliveries: (options = {}) => request("/alerts/email-deliveries?limit=20", {
    headers: authHeaders(), signal: options.signal,
  }),
  getBreakerEvents: (breakerId, options = {}) => request(
    `/api/breakers/${encodeURIComponent(breakerId)}/events?limit=10`,
    { headers: authHeaders(), signal: options.signal },
  ),
  getProtectionConfig: (breakerId, options = {}) => request(
    `/api/breakers/${encodeURIComponent(breakerId)}/protection-config`,
    { headers: authHeaders(), signal: options.signal },
  ),
  saveProtectionConfig: (breakerId, settings) => request(`/api/breakers/${encodeURIComponent(breakerId)}/protection-config`, {
    method: "PUT", headers: authHeaders(), body: JSON.stringify({ settings }),
  }),
  recoverBreaker: (breakerId, body) => request(`/api/breakers/${encodeURIComponent(breakerId)}/recovery`, {
    method: "POST", headers: authHeaders(), body: JSON.stringify(body),
  }),
  pauseBreaker: (breakerId) => request(`/api/breakers/${encodeURIComponent(breakerId)}/pause`, {
    method: "POST", headers: authHeaders(),
  }),
  getCommandStatus: (id) => request(`/api/commands/${encodeURIComponent(id)}`, { headers: authHeaders() }),
  setupEquipment: (body) => request("/api/equipment/setup", { method: "POST", headers: authHeaders(), body: JSON.stringify(body) }),
  addEquipmentCircuit: (id, body) => request(`/api/equipment/${encodeURIComponent(id)}/circuits`, { method: "POST", headers: authHeaders(), body: JSON.stringify(body) }),
  getEmailPreview: (kind) => request(`/api/email/preview/${encodeURIComponent(kind)}`, { headers: authHeaders() }),

  addDevice: (device) =>
    request("/api/devices", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(device),
    }),

  updateDeviceChannel: (deviceId, channel) =>
    request(`/api/devices/${encodeURIComponent(deviceId)}/channel`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ channel }),
    }),

  rotateDeviceKey: (deviceId) =>
    request(`/api/devices/${encodeURIComponent(deviceId)}/rotate-key`, {
      method: "POST",
      headers: authHeaders(),
    }),

  deleteDevice: (deviceId) =>
    request(`/api/devices/${encodeURIComponent(deviceId)}`, {
      method: "DELETE",
      headers: authHeaders(),
    }),
  };
}

export const api = createApiClient({ baseUrl: API_URL });
