export async function persistAlertAction(apiClient, alertId, action, refreshAlerts) {
  if (action === "read") {
    await apiClient.markAlertRead(alertId);
  } else if (action === "acknowledge") {
    await apiClient.acknowledgeAlert(alertId);
  } else {
    throw new Error(`Unsupported alert action: ${action}`);
  }
  refreshAlerts();
}

export async function persistAllAlertsRead(apiClient, refreshAlerts) {
  await apiClient.markAllAlertsRead();
  refreshAlerts();
}
