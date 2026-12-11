import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import {
  persistAlertAction,
  persistAllAlertsRead,
} from "../utils/alertActions";
import "./AlertsCenter.css";
import EmailNotifications from "../components/EmailNotifications";
import { alertKindLabel } from "../utils/systemStatus";

const AlertsCenterContext = createContext(null);
const HISTORY_PAGE_SIZE = 50;

function formatAlertTime(value) {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function alertBreakerName(alert) {
  return alert.breaker_name || alert.nickname || alert.breaker_id || "Unknown breaker";
}

function useAlertsCenter() {
  const context = useContext(AlertsCenterContext);
  if (!context) throw new Error("AlertsCenter components require AlertsCenterProvider");
  return context;
}

export function AlertsCenterProvider({ children }) {
  const [activeAlerts, setActiveAlerts] = useState([]);
  const [historyAlerts, setHistoryAlerts] = useState([]);
  const [recentAlerts, setRecentAlerts] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [preferences, setPreferences] = useState(null);
  const [preferencesVersion, setPreferencesVersion] = useState(0);
  const [breakerOptionsVersion, setBreakerOptionsVersion] = useState(0);
  const [breakers, setBreakers] = useState([]);
  const [breakerOptionsError, setBreakerOptionsError] = useState("");
  const [filters, setFilters] = useState({
    breaker_id: "",
    severity: "",
    status: "all",
    from: "",
    to: "",
  });
  const [offset, setOffset] = useState(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [alertsError, setAlertsError] = useState("");
  const [preferencesError, setPreferencesError] = useState("");
  const [actionError, setActionError] = useState("");
  const [activeAction, setActiveAction] = useState("");
  const [savingPreference, setSavingPreference] = useState(false);
  const actionInProgress = useRef(false);
  const preferenceInProgress = useRef(false);

  const historyQuery = useMemo(
    () => ({
      ...filters,
      limit: HISTORY_PAGE_SIZE,
      offset,
    }),
    [filters, offset]
  );

  useEffect(() => {
    let active = true;
    let loadingRequest = false;
    const controller = new AbortController();

    async function loadAlerts() {
      if (loadingRequest) return;
      loadingRequest = true;
      setLoading(true);
      try {
        const [activeResult, historyResult, recentResult, countResult] =
          await Promise.all([
            api.getAlerts({ status: "active" }, { signal: controller.signal }),
            api.getAlerts(historyQuery, { signal: controller.signal }),
            api.getAlerts({ status: "all", limit: 10 }, { signal: controller.signal }),
            api.getUnreadAlertCount({ signal: controller.signal }),
          ]);
        if (!Array.isArray(activeResult) || !Array.isArray(historyResult) || !Array.isArray(recentResult)) {
          throw new Error("The server returned an unexpected alert response.");
        }
        const nextUnreadCount = Number(countResult?.unread_count);
        if (!Number.isInteger(nextUnreadCount) || nextUnreadCount < 0) {
          throw new Error("The server returned an invalid unread alert count.");
        }
        if (!active) return;
        setActiveAlerts(activeResult);
        setHistoryAlerts(historyResult);
        setRecentAlerts(recentResult);
        setUnreadCount(nextUnreadCount);
        setAlertsError("");
      } catch (error) {
        if (active && error.name !== "AbortError") setAlertsError(error.message);
      } finally {
        loadingRequest = false;
        if (active) setLoading(false);
      }
    }

    loadAlerts();
    const timer = window.setInterval(loadAlerts, 15000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [historyQuery, refreshVersion]);

  useEffect(() => {
    let active = true;
    api.getNotificationPreferences()
      .then((result) => {
        if (active) {
          setPreferences(result);
          setPreferencesError("");
        }
      })
      .catch((error) => {
        if (active) setPreferencesError(error.message);
      });
    api.getPanels()
      .then((result) => {
        if (active) {
          if (!Array.isArray(result?.panels) || !Array.isArray(result?.unassigned_breakers)) {
            throw new Error("The server returned an unexpected panel hierarchy.");
          }
          setBreakers([
            ...result.panels.flatMap((panel) =>
              panel.breakers.map((breaker) => ({ ...breaker, panel_name: panel.name }))
            ),
            ...result.unassigned_breakers.map((breaker) => ({
              ...breaker,
              panel_name: "Unassigned",
            })),
          ]);
          setBreakerOptionsError("");
        }
      })
      .catch((error) => {
        if (active) setBreakerOptionsError(error.message);
      });
    return () => {
      active = false;
    };
  }, [preferencesVersion, breakerOptionsVersion]);

  const refreshAlerts = useCallback(() => {
    setRefreshVersion((version) => version + 1);
  }, []);

  const refreshPreferences = useCallback(() => {
    setPreferencesVersion((version) => version + 1);
  }, []);

  const refreshBreakerOptions = useCallback(() => {
    setBreakerOptionsVersion((version) => version + 1);
  }, []);

  const runAlertAction = useCallback(async (alertId, action) => {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setActiveAction(`${action}:${alertId}`);
    setActionError("");
    try {
      await persistAlertAction(api, alertId, action, refreshAlerts);
    } catch (error) {
      setActionError(error.message);
    } finally {
      actionInProgress.current = false;
      setActiveAction("");
    }
  }, [refreshAlerts]);

  const markAllRead = useCallback(async () => {
    if (actionInProgress.current) return;
    actionInProgress.current = true;
    setActiveAction("read-all");
    setActionError("");
    try {
      await persistAllAlertsRead(api, refreshAlerts);
    } catch (error) {
      setActionError(error.message);
    } finally {
      actionInProgress.current = false;
      setActiveAction("");
    }
  }, [refreshAlerts]);

  const saveInAppPreference = useCallback(async (enabled) => {
    if (preferenceInProgress.current) return;
    preferenceInProgress.current = true;
    setSavingPreference(true);
    setPreferencesError("");
    try {
      const saved = await api.updateNotificationPreferences({ in_app_enabled: enabled });
      setPreferences(saved);
    } catch (error) {
      setPreferencesError(error.message);
    } finally {
      preferenceInProgress.current = false;
      setSavingPreference(false);
    }
  }, []);

  const setFilter = useCallback((name, value) => {
    setOffset(0);
    setFilters((previous) => ({ ...previous, [name]: value }));
  }, []);

  const value = useMemo(
    () => ({
      activeAlerts,
      historyAlerts,
      recentAlerts,
      unreadCount,
      preferences,
      breakerOptionsError,
      breakers,
      filters,
      setFilter,
      setOffset,
      loading,
      alertsError,
      preferencesError,
      actionError,
      activeAction,
      savingPreference,
      refreshAlerts,
      refreshPreferences,
      refreshBreakerOptions,
      runAlertAction,
      markAllRead,
      saveInAppPreference,
    }),
    [
      activeAlerts,
      historyAlerts,
      recentAlerts,
      unreadCount,
      preferences,
      breakerOptionsError,
      breakers,
      filters,
      setFilter,
      loading,
      alertsError,
      preferencesError,
      actionError,
      activeAction,
      savingPreference,
      refreshAlerts,
      refreshPreferences,
      refreshBreakerOptions,
      runAlertAction,
      markAllRead,
      saveInAppPreference,
    ]
  );

  return (
    <AlertsCenterContext.Provider value={value}>
      {children}
    </AlertsCenterContext.Provider>
  );
}

function AlertActions({ alert, compact = false }) {
  const { activeAction, runAlertAction } = useAlertsCenter();
  const busy = activeAction.endsWith(`:${alert.id}`) || activeAction === "read-all";
  return (
    <div className={`alert-center__actions${compact ? " alert-center__actions--compact" : ""}`}>
      {!alert.is_read && (
        <button
          type="button"
          disabled={busy || Boolean(activeAction)}
          onClick={() => runAlertAction(alert.id, "read")}
        >
          {activeAction === `read:${alert.id}` ? "Marking read..." : "Mark read"}
        </button>
      )}
      {!alert.resolved && !alert.is_acknowledged && (
        <button
          type="button"
          disabled={busy || Boolean(activeAction)}
          onClick={() => runAlertAction(alert.id, "acknowledge")}
        >
          {activeAction === `acknowledge:${alert.id}` ? "Acknowledging..." : "Acknowledge"}
        </button>
      )}
      {alert.is_acknowledged && <span className="alert-center__state">Acknowledged</span>}
    </div>
  );
}

function AlertItem({ alert, compact = false }) {
  const status = alert.resolved ? "Resolved" : "Active";
  const metric = alertKindLabel(alert);
  return (
    <article className={`alert-center__item${alert.resolved ? " alert-center__item--resolved" : ""}`}>
      <div className="alert-center__item-main">
        <div className="alert-center__item-heading">
          <strong>{alertBreakerName(alert)}</strong>
          <span className={`alert-center__severity alert-center__severity--${String(alert.severity || "medium").toLowerCase()}`}>
            {alert.severity || "Unspecified"}
          </span>
          <span className={`alert-center__status alert-center__status--${alert.resolved ? "resolved" : "active"}`}>
            {status}
          </span>
        </div>
        <span className="alert-center__kind">{metric}</span>
        <p>{alert.message || alert.title || "Alert details unavailable."}</p>
        {alert.appliance_label && alert.alert_kind !== "FAULT" && alert.metric !== "fault" && (
          <p className="alert-center__evidence">
            Model-assisted appliance label: {alert.appliance_label}
          </p>
        )}
        {Number(alert.occurrence_count) > 1 && (
          <p className="alert-center__evidence">
            {alert.occurrence_count} occurrences; last occurrence {formatAlertTime(alert.last_occurrence_at)}
          </p>
        )}
        <time dateTime={alert.created_at}>{formatAlertTime(alert.created_at)}</time>
      </div>
      <AlertActions alert={alert} compact={compact} />
    </article>
  );
}

export function NotificationBell({ selectedBreakerId = "" }) {
  const [open, setOpen] = useState(false);
  const {
    recentAlerts,
    unreadCount,
    preferences,
    loading,
    alertsError,
    actionError,
    activeAction,
    markAllRead,
    refreshAlerts,
  } = useAlertsCenter();
  const notificationsEnabled = preferences?.in_app_enabled !== false;

  return (
    <div className="alert-center__bell-wrap">
      <button
        className="alert-center__bell"
        type="button"
        aria-label={
          alertsError
            ? "Notifications, count unavailable"
            : loading
              ? "Notifications, loading unread count"
              : `Notifications, ${unreadCount} unread`
        }
        aria-expanded={open}
        aria-controls="notification-menu"
        onClick={() => setOpen((value) => !value)}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
        </svg>
        {notificationsEnabled && !alertsError && unreadCount > 0 && (
          <span className="alert-center__badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
        )}
      </button>
      {open && (
        <div className="alert-center__menu" id="notification-menu">
          <div className="alert-center__menu-heading">
            <div>
              <strong>Notifications</strong>
              <span>
                {alertsError
                  ? "Count unavailable"
                  : loading
                    ? "Loading unread count"
                    : `${unreadCount} unread`}
              </span>
            </div>
            <button type="button" aria-label="Refresh notifications" onClick={refreshAlerts}>Refresh</button>
          </div>
          {!notificationsEnabled && (
            <p className="alert-center__notice">
              In-app notifications are paused. Active electrical alerts remain visible below.
            </p>
          )}
          {alertsError && <p className="alert-center__error" role="alert">{alertsError}</p>}
          {actionError && <p className="alert-center__error" role="alert">{actionError}</p>}
          {loading && recentAlerts.length === 0 && <p className="alert-center__empty">Loading alerts...</p>}
          {notificationsEnabled && !loading && !alertsError && recentAlerts.length === 0 && (
            <p className="alert-center__empty">
              {selectedBreakerId
                ? "No alerts have been recorded for this breaker."
                : "Select a breaker to view its notification details."}
            </p>
          )}
          {notificationsEnabled && recentAlerts.map((alert) => <AlertItem key={alert.id} alert={alert} compact />)}
          <div className="alert-center__menu-footer">
            <button type="button" disabled={unreadCount === 0 || Boolean(activeAction)} onClick={markAllRead}>
              {activeAction === "read-all" ? "Marking all read..." : "Mark all read"}
            </button>
            <a href={selectedBreakerId ? `/activity?breaker_id=${encodeURIComponent(selectedBreakerId)}` : "/activity"} onClick={() => setOpen(false)}>View alert history</a>
          </div>
        </div>
      )}
    </div>
  );
}

export function AlertsHistory({ selectedBreakerId = "" }) {
  const {
    activeAlerts,
    historyAlerts,
    unreadCount,
    breakers,
    filters,
    setFilter,
    setOffset,
    loading,
    alertsError,
    preferences,
    preferencesError,
    breakerOptionsError,
    actionError,
    activeAction,
    savingPreference,
    refreshAlerts,
    refreshPreferences,
    refreshBreakerOptions,
    markAllRead,
    saveInAppPreference,
  } = useAlertsCenter();

  const hasMore = historyAlerts.length === HISTORY_PAGE_SIZE;
  useEffect(() => {
    setFilter("breaker_id", selectedBreakerId);
  }, [selectedBreakerId, setFilter]);

  return (
    <section className="alerts-center" id="alerts-history" aria-labelledby="alerts-heading">
      <div className="section-title-row">
        <div>
          <p className="eyebrow">Electrical events</p>
          <h2 id="alerts-heading">Alerts and history</h2>
        </div>
        <span className="alert-count">
          {alertsError
            ? "Count unavailable"
            : loading
              ? "Loading"
              : `${unreadCount} unread`}
        </span>
      </div>

      {alertsError && (
        <div className="alert-center__error alert-center__error--banner" role="alert">
          <span>{alertsError}</span>
          <button type="button" onClick={refreshAlerts}>Retry</button>
        </div>
      )}
      {actionError && <p className="alert-center__error" role="alert">{actionError}</p>}

      <div className="alert-center__active">
        <div className="alert-center__subheading">
          <div>
            <h3>Active electrical alerts</h3>
            <p>These safety indications stay visible regardless of notification preferences.</p>
          </div>
          <span>
            {loading
              ? "Loading"
              : alertsError
                ? "Unavailable"
                : `${activeAlerts.length} active`}
          </span>
        </div>
        <div className="alerts-list">
          {activeAlerts.length === 0 && !alertsError && (
            <p className="alert-center__empty">
              {loading
                ? "Loading active alerts..."
                : !selectedBreakerId
                  ? "Select a breaker to view its active alert status."
                  : "No active electrical alerts for this breaker."}
            </p>
          )}
          {activeAlerts.map((alert) => <AlertItem key={alert.id} alert={alert} />)}
        </div>
      </div>

      <div className="alert-center__history">
        <div className="alert-center__subheading">
          <div>
            <h3>Alert history</h3>
            <p>Read and acknowledgment are saved separately from telemetry-driven resolution.</p>
          </div>
          <button type="button" disabled={unreadCount === 0 || Boolean(activeAction)} onClick={markAllRead}>
            {activeAction === "read-all" ? "Marking all read..." : "Mark all read"}
          </button>
        </div>
        <div className="alert-center__filters" aria-label="Filter alert history">
          <label>
            Breaker
            <select value={filters.breaker_id} onChange={(event) => setFilter("breaker_id", event.target.value)}>
              <option value="">All breakers</option>
              {breakers.map((breaker) => (
                <option key={breaker.breaker_id} value={breaker.breaker_id}>
                  {breaker.panel_name} · {breaker.name || "Breaker"} ·{" "}
                  {breaker.controller_name || breaker.controller_id} · channel{" "}
                  {breaker.channel_number}
                </option>
              ))}
            </select>
          </label>
          <label>
            Severity
            <select value={filters.severity} onChange={(event) => setFilter("severity", event.target.value)}>
              <option value="">All severities</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </label>
          <label>
            Status
            <select value={filters.status} onChange={(event) => setFilter("status", event.target.value)}>
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
          <label>
            From
            <input type="date" value={filters.from} onChange={(event) => setFilter("from", event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={filters.to} onChange={(event) => setFilter("to", event.target.value)} />
          </label>
          <button
            type="button"
            className="alert-center__clear-filters"
            onClick={() => {
              setFilter("breaker_id", "");
              setFilter("severity", "");
              setFilter("status", "all");
              setFilter("from", "");
              setFilter("to", "");
            }}
          >
            Clear filters
          </button>
        </div>
        <div className="alerts-list">
          {historyAlerts.length === 0 && !alertsError && (
            <p className="alert-center__empty">
              {loading ? "Loading alert history..." : "No alerts match these filters."}
            </p>
          )}
          {historyAlerts.map((alert) => <AlertItem key={alert.id} alert={alert} />)}
        </div>
        {hasMore && (
          <button
            className="alert-center__load-more"
            type="button"
            disabled={loading}
            onClick={() => setOffset((value) => value + HISTORY_PAGE_SIZE)}
          >
            Load more alerts
          </button>
        )}
      </div>

      <div className="alert-center__preferences">
        <div className="alert-center__subheading">
          <div>
            <h3>Notification preferences</h3>
            <p>Preferences are saved to your account. Electrical alerts remain visible when notifications are paused.</p>
          </div>
        </div>
        {preferencesError && (
          <div className="alert-center__error" role="alert">
            <span>{preferencesError}</span>
            <button type="button" onClick={refreshPreferences}>Retry</button>
          </div>
        )}
        {breakerOptionsError && (
          <p className="alert-center__error" role="alert">
            Breaker filter options could not be loaded: {breakerOptionsError}
            <button type="button" onClick={refreshBreakerOptions}>Retry</button>
          </p>
        )}
        <label className="alert-center__preference-toggle">
          <input
            type="checkbox"
            checked={preferences?.in_app_enabled ?? true}
            disabled={!preferences || savingPreference}
            onChange={(event) => saveInAppPreference(event.target.checked)}
          />
          <span>
            <strong>In-app notification badge and feed</strong>
            <small>{savingPreference ? "Saving..." : "Pause the notification badge and feed; the active alert list remains available."}</small>
          </span>
        </label>
        <div className="alert-center__unavailable">
          <p><strong>Appliance updates:</strong> unavailable - no backend notification event feed is configured.</p>
          <p><strong>Anomaly alerts:</strong> unavailable - no live anomaly event API is configured.</p>
        </div>
        <EmailNotifications />
      </div>
    </section>
  );
}
