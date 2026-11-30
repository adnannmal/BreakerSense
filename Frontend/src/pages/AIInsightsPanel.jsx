import { useState } from "react";
import "./AIInsightsPanel.css";

const PREVIEW_INSIGHTS = {
  appliances: [
    {
      id: "air-conditioning",
      name: "Air conditioning",
      confidence: 93,
      powerWatts: 1280,
      status: "Likely active",
      pattern: "Compressor cycle detected",
    },
    {
      id: "refrigerator",
      name: "Refrigerator",
      confidence: 88,
      powerWatts: 145,
      status: "Recurring",
      pattern: "Steady repeating compressor pattern",
    },
  ],
  anomalies: [
    {
      id: "unexpected-load",
      severity: "Medium",
      title: "Unexpected sustained load",
      summary: "Estimated draw is 38% above the typical evening baseline for 12 minutes.",
      observedAt: "Today, 4:18 PM",
      recommendation: "Review recently used equipment on this circuit.",
    },
    {
      id: "standby-drift",
      severity: "Low",
      title: "Standby consumption increased",
      summary: "Overnight usage is 16% higher than the recent 7-day pattern.",
      observedAt: "Today, 1:05 AM",
      recommendation: "Compare overnight readings with the circuit's usual standby usage.",
    },
  ],
  notifications: [
    {
      id: "load-notification",
      category: "anomaly",
      title: "Unusual sustained load",
      message: "Estimated draw is 38% above the typical evening baseline.",
      time: "4:18 PM",
      read: false,
    },
    {
      id: "appliance-notification",
      category: "appliance",
      title: "Appliance identified",
      message: "A repeating compressor pattern may match a refrigerator.",
      time: "3:42 PM",
      read: false,
    },
    {
      id: "standby-notification",
      category: "anomaly",
      title: "Standby pattern changed",
      message: "Overnight usage is 16% above its recent baseline.",
      time: "1:05 AM",
      read: true,
    },
  ],
};

function AIInsightsPanel({ deviceLabel, data = PREVIEW_INSIGHTS, isPreview = true }) {
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [readNotificationIds, setReadNotificationIds] = useState(() => new Set());
  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = useState(() => new Set());
  const [preferences, setPreferences] = useState({
    inApp: true,
    applianceUpdates: true,
    anomalyAlerts: true,
    email: false,
  });

  const appliances = data?.appliances || [];
  const anomalies = data?.anomalies || [];
  const notifications = data?.notifications || [];
  const visibleNotifications = notifications.filter((notification) =>
    preferences.inApp &&
    (notification.category === "appliance"
      ? preferences.applianceUpdates
      : preferences.anomalyAlerts)
  );
  const unreadCount = visibleNotifications.filter(
    (notification) => !notification.read && !readNotificationIds.has(notification.id)
  ).length;
  const openAlertCount = anomalies.filter(
    (alert) => !acknowledgedAlertIds.has(alert.id)
  ).length;

  function markNotificationRead(notificationId) {
    setReadNotificationIds((current) => new Set(current).add(notificationId));
  }

  function markAllNotificationsRead() {
    setReadNotificationIds(
      (current) => new Set([...current, ...visibleNotifications.map(({ id }) => id)])
    );
  }

  function acknowledgeAlert(alertId) {
    setAcknowledgedAlertIds((current) => new Set(current).add(alertId));
  }

  function updatePreference(name, value) {
    setPreferences((current) => ({ ...current, [name]: value }));
  }

  return (
    <section className="ai-insights-section" aria-labelledby="ai-insights-heading">
      <div className="ai-insights-header">
        <div>
          <p className="eyebrow">Assisted monitoring</p>
          <h2 id="ai-insights-heading">AI insights</h2>
          <p className="ai-insights-description">
            {deviceLabel ? `For ${deviceLabel}. ` : ""}
            {isPreview
              ? "Preview only — sample data; AI analysis is not connected yet."
              : "Generated from the selected breaker's usage data."}
          </p>
        </div>
        <div className="ai-insights-actions">
          {isPreview && <span className="ai-preview-badge">Preview data</span>}
          <div className="ai-notification-menu">
            <button
              className="ai-notification-button"
              type="button"
              aria-expanded={notificationsOpen}
              aria-controls="ai-notifications-panel"
              onClick={() => setNotificationsOpen((open) => !open)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
              </svg>
              <span>Notifications</span>
              {unreadCount > 0 && (
                <span className="ai-notification-count" aria-label={`${unreadCount} unread`}>
                  {unreadCount}
                </span>
              )}
            </button>
            {notificationsOpen && (
              <div
                className="ai-notification-popover"
                id="ai-notifications-panel"
                role="region"
                aria-label="AI notifications"
              >
                <div className="ai-notification-heading">
                  <div>
                    <h3>Notifications</h3>
                    <p>{unreadCount ? `${unreadCount} unread` : "You're all caught up"}</p>
                  </div>
                  <button
                    className="ai-text-button"
                    type="button"
                    onClick={markAllNotificationsRead}
                    disabled={unreadCount === 0}
                  >
                    Mark all read
                  </button>
                </div>
                {visibleNotifications.length > 0 ? (
                  <ul className="ai-notification-list">
                    {visibleNotifications.map((notification) => {
                      const isRead =
                        notification.read || readNotificationIds.has(notification.id);
                      return (
                        <li key={notification.id}>
                          <button
                            className={`ai-notification-item${isRead ? " is-read" : ""}`}
                            type="button"
                            onClick={() => markNotificationRead(notification.id)}
                          >
                            <span className="ai-notification-dot" aria-hidden="true" />
                            <span className="ai-notification-copy">
                              <strong>{notification.title}</strong>
                              <span>{notification.message}</span>
                            </span>
                            <time>{notification.time}</time>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="ai-empty-notifications">
                    No notifications match your current preferences.
                  </p>
                )}
                <details className="ai-notification-preferences">
                  <summary>Notification preferences</summary>
                  <div className="ai-preference-list">
                    <label>
                      <input
                        type="checkbox"
                        checked={preferences.inApp}
                        onChange={(event) => updatePreference("inApp", event.target.checked)}
                      />
                      In-app notifications
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={preferences.applianceUpdates}
                        onChange={(event) =>
                          updatePreference("applianceUpdates", event.target.checked)
                        }
                      />
                      Appliance identification updates
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={preferences.anomalyAlerts}
                        onChange={(event) =>
                          updatePreference("anomalyAlerts", event.target.checked)
                        }
                      />
                      Anomaly alerts
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={preferences.email}
                        onChange={(event) => updatePreference("email", event.target.checked)}
                      />
                      Email delivery (preview only)
                    </label>
                  </div>
                  <p className="ai-preference-note">
                    Preferences are local to this preview and are not saved to an account.
                  </p>
                </details>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="ai-insights-grid">
        <article className="ai-panel" aria-labelledby="ai-appliances-heading">
          <div className="ai-panel-heading">
            <div>
              <h3 id="ai-appliances-heading">Appliance identification</h3>
              <p>Possible devices inferred from electrical usage patterns.</p>
            </div>
            <span className="ai-panel-count">{appliances.length} identified</span>
          </div>
          {appliances.length > 0 ? (
            <ul className="ai-appliance-list">
              {appliances.map((appliance) => (
                <li className="ai-appliance-item" key={appliance.id}>
                  <div className="ai-appliance-title-row">
                    <div>
                      <h4>{appliance.name}</h4>
                      <p>{appliance.pattern}</p>
                    </div>
                    <span className="ai-appliance-status">{appliance.status}</span>
                  </div>
                  <div className="ai-confidence-row">
                    <div
                      className="ai-confidence-track"
                      role="meter"
                      aria-label={`${appliance.name} identification confidence`}
                      aria-valuemin="0"
                      aria-valuemax="100"
                      aria-valuenow={appliance.confidence}
                    >
                      <span style={{ width: `${appliance.confidence}%` }} />
                    </div>
                    <strong>{appliance.confidence}%</strong>
                    <span>confidence</span>
                  </div>
                  <p className="ai-appliance-power">
                    Estimated draw <strong>{appliance.powerWatts.toLocaleString()} W</strong>
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ai-empty-state">
              No appliance patterns identified for this breaker yet.
            </p>
          )}
          <p className="ai-disclaimer">
            Identifications are estimates. Confirm equipment before taking action.
          </p>
        </article>

        <article className="ai-panel" aria-labelledby="ai-anomalies-heading">
          <div className="ai-panel-heading">
            <div>
              <h3 id="ai-anomalies-heading">Anomaly detection &amp; alerts</h3>
              <p>Changes from the expected usage pattern.</p>
            </div>
            <span className="ai-panel-count">
              {openAlertCount} needs review
            </span>
          </div>
          {anomalies.length > 0 ? (
            <ul className="ai-anomaly-list">
              {anomalies.map((alert) => {
                const acknowledged = acknowledgedAlertIds.has(alert.id);
                const severityLabel = String(alert.severity || "Medium");
                const severityValue = severityLabel.toLowerCase();
                const severity = ["high", "medium", "low"].includes(severityValue)
                  ? severityValue
                  : "medium";
                return (
                  <li
                    className={`ai-anomaly-card ai-anomaly-card--${severity}${acknowledged ? " is-acknowledged" : ""}`}
                    key={alert.id}
                  >
                    <div className="ai-anomaly-title-row">
                      <div>
                        <span className="ai-alert-kind">AI alert</span>
                        <h4>{alert.title}</h4>
                      </div>
                      <span className={`ai-severity ai-severity--${severity}`}>
                        {severityLabel}
                      </span>
                    </div>
                    <p className="ai-anomaly-summary">{alert.summary}</p>
                    <p className="ai-anomaly-recommendation">
                      <strong>Suggested review:</strong> {alert.recommendation}
                    </p>
                    <div className="ai-anomaly-footer">
                      <time>{alert.observedAt}</time>
                      <button
                        className="ai-acknowledge-button"
                        type="button"
                        onClick={() => acknowledgeAlert(alert.id)}
                        disabled={acknowledged}
                      >
                        {acknowledged ? "Acknowledged" : "Acknowledge"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="ai-empty-state">
              No unusual patterns detected in the available data.
            </p>
          )}
          {isPreview && (
            <p className="ai-disclaimer">
              Sample alerts only — no live AI analysis or notification delivery is active.
            </p>
          )}
        </article>
      </div>
    </section>
  );
}

export default AIInsightsPanel;
