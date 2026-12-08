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

function isFaultAlert(alert) {
  return String(alert.alert_kind || "").toUpperCase() === "FAULT";
}

function isAlertResolved(alert) {
  return alert.resolved === true || Boolean(alert.resolved_at);
}

function resolvedReasonLabel(reason) {
  const labels = {
    BELOW_RESET_LEVEL: "Warning dropped below its reset level",
    FAULT_RESET_REPORTED: "Firmware reported a fault reset",
    TELEMETRY_REPORTS_CLEAR: "Telemetry reported the fault clear",
    SUPERSEDED_BY_NEWER_STATUS: "A newer fault status superseded this report",
  };
  return labels[reason] || "Resolution reason unavailable";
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
      {!isAlertResolved(alert) && !alert.is_acknowledged && (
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
  const resolved = isAlertResolved(alert);
  const fault = isFaultAlert(alert);
  const status = resolved ? "Resolved" : "Active";
  const metric = fault
    ? "Fault event"
    : alert.metric
      ? `${alert.metric} threshold`
      : alert.alert_kind
        ? `${String(alert.alert_kind).replace(/_/g, " ")} alert`
        : "Electrical alert";
  return (
    <article className={`alert-center__item${resolved ? " alert-center__item--resolved" : ""}${fault ? " alert-center__item--fault" : ""}`}>
      <div className="alert-center__item-main">
        <div className="alert-center__item-heading">
          <strong>{alertBreakerName(alert)}</strong>
          {fault && <span className="alert-center__kind-badge">Fault</span>}
          <span className={`alert-center__severity alert-center__severity--${String(alert.severity || "medium").toLowerCase()}`}>
            {alert.severity || "Unspecified"}
          </span>
          <span className={`alert-center__status alert-center__status--${resolved ? "resolved" : "active"}`}>
            {status}
          </span>
        </div>
        <span className="alert-center__kind">{metric}</span>
        <p>{alert.message || alert.title || "Alert details unavailable."}</p>
        {alert.fault_code && (
          <p className="alert-center__evidence">Fault code: {alert.fault_code}</p>
        )}
        {alert.unit && (alert.observed_value != null || alert.threshold_value != null) && (
          <p className="alert-center__evidence">
            {alert.observed_value != null && `Observed: ${alert.observed_value} ${alert.unit}`}
            {alert.observed_value != null && alert.threshold_value != null && " · "}
            {alert.threshold_value != null && `Limit: ${alert.threshold_value} ${alert.unit}`}
          </p>
        )}
        {alert.device_event_id != null && (
          <p className="alert-center__evidence">
            Event record ID: {alert.device_event_id}
          </p>
        )}
        {alert.appliance_label && (
          <p className="alert-center__evidence">
            Model-assisted appliance label: {alert.appliance_label}
          </p>
        )}
        {alert.occurred_at && fault && (
          <p className="alert-center__evidence">
            Latest trip time: {formatAlertTime(alert.occurred_at)}
          </p>
        )}
        {alert.last_occurrence_at && (
          <p className="alert-center__evidence">
            {Number(alert.occurrence_count) > 1
              ? `${alert.occurrence_count} occurrences; latest occurrence `
              : "Latest occurrence "}
            {formatAlertTime(alert.last_occurrence_at)}
          </p>
        )}
        {resolved && (
          <p className="alert-center__evidence">
            Resolved {formatAlertTime(alert.resolved_at)}
            {alert.resolved_reason && ` · ${resolvedReasonLabel(alert.resolved_reason)}`}
          </p>
        )}
        <p className="alert-center__first-seen">
          First seen: <time dateTime={alert.created_at}>{formatAlertTime(alert.created_at)}</time>
        </p>
      </div>
      <AlertActions alert={alert} compact={compact} />
    </article>
  );
}

function EmailDeliveryHistory({ refreshKey }) {
  const [deliveryState, setDeliveryState] = useState({ status: "loading", deliveries: [], error: "" });

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    api.getEmailDeliveries(10, { signal: controller.signal })
      .then((result) => {
        if (!Array.isArray(result?.deliveries)) {
          throw new Error("The server returned an unexpected email delivery response.");
        }
        if (active) {
          setDeliveryState({ status: "loaded", deliveries: result.deliveries, error: "" });
        }
      })
      .catch((requestError) => {
        if (active && requestError.name !== "AbortError") {
          setDeliveryState({ status: "error", deliveries: [], error: requestError.message });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshKey]);

  return (
    <div className="alert-center__deliveries">
      <h4>Recent email delivery attempts</h4>
      {deliveryState.status === "loading" && (
        <p className="alert-center__email-status" role="status">Loading delivery attempts...</p>
      )}
      {deliveryState.status === "error" && (
        <p className="alert-center__error" role="alert">{deliveryState.error}</p>
      )}
      {deliveryState.status === "loaded" && deliveryState.deliveries.length === 0 && (
        <p className="alert-center__email-status">No delivery attempts are recorded.</p>
      )}
      {deliveryState.deliveries.length > 0 && (
        <ul>
          {deliveryState.deliveries.map((delivery) => (
            <li key={delivery.id}>
              <strong>{delivery.kind || "Email"} · {delivery.status || "Status unknown"}</strong>
              <span>{formatAlertTime(delivery.created_at)}</span>
              {delivery.status === "SENT" && delivery.provider_accepted && (
                <span>Accepted by provider; inbox receipt is not confirmed.</span>
              )}
              {delivery.last_error && <span role="alert">{delivery.last_error}</span>}
              {delivery.cancelled_reason && <span>{delivery.cancelled_reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EmailPreferences({ preferences, refreshPreferences }) {
  const [addressDraft, setAddressDraft] = useState(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [deliveryRefresh, setDeliveryRefresh] = useState(0);

  const email = preferences?.email || {};
  const emailStatus = preferences?.email_status || {};
  const address = addressDraft ?? email.address ?? "";
  const emailCapabilityReported = typeof preferences?.capabilities?.email === "boolean";
  const emailCapabilitySupported =
    !emailCapabilityReported || preferences?.capabilities?.email === true;
  const providerConfigured = emailStatus.provider_configured === true;
  const recipientVerified = emailStatus.recipient_verified === true || email.verified === true;
  const hasRecipient = Boolean(email.address);
  const recipientUnchanged = address.trim() === (email.address || "");
  const canConfigureEmail = providerConfigured && emailCapabilitySupported;
  const canEnableEmail = canConfigureEmail && recipientVerified;

  async function performEmailAction(action, operation, successMessage) {
    if (busyAction) return null;
    setBusyAction(action);
    setError("");
    setMessage("");
    try {
      const result = await operation();
      refreshPreferences();
      setDeliveryRefresh((version) => version + 1);
      setMessage(successMessage(result));
      return result;
    } catch (requestError) {
      setError(requestError.message);
      return null;
    } finally {
      setBusyAction("");
    }
  }

  function handleSaveRecipient(event) {
    event.preventDefault();
    const normalized = address.trim();
    if (!normalized) {
      setError("Enter an email address.");
      return;
    }
    setAddressDraft(normalized);
    performEmailAction(
      "save-recipient",
      () => api.setEmailRecipient(normalized),
      (result) => result?.verification_email?.status === "QUEUED"
        ? "Verification email queued. A queued status does not confirm delivery or inbox receipt."
        : "Email address saved. Verify it before enabling email notifications."
    );
  }

  function handleVerify(event) {
    event.preventDefault();
    const normalized = verificationCode.trim();
    if (!normalized) {
      setError("Enter the verification code.");
      return;
    }
    performEmailAction(
      "verify",
      () => api.verifyEmailRecipient(normalized),
      () => "Email address verified."
    ).then((result) => {
      if (result) setVerificationCode("");
    });
  }

  function handlePreferenceChange(event) {
    const { name, checked } = event.target;
    performEmailAction(
      name,
      () => api.updateNotificationPreferences({ [name]: checked }),
      () => "Email notification preference saved."
    );
  }

  function handleRemoveRecipient() {
    if (!window.confirm("Remove this email address from notification preferences?")) return;
    performEmailAction(
      "remove-recipient",
      () => api.removeEmailRecipient(),
      () => "Email address removed."
    ).then((result) => {
      if (result) setAddressDraft("");
    });
  }

  function handleTestEmail() {
    if (!window.confirm("Queue a test email to the verified notification address?")) return;
    performEmailAction(
      "test-email",
      () => api.queueTestEmail(),
      (result) => {
        const status = result?.delivery?.status || result?.status || "QUEUED";
        return `Test email status: ${status}. Queued or provider-accepted mail is not proof of inbox receipt.`;
      }
    );
  }

  return (
    <div className="alert-center__email">
      <div className="alert-center__email-status" aria-live="polite">
        <p>
          <strong>Email provider:</strong>{" "}
          {!preferences
            ? "Checking availability..."
            : providerConfigured
              ? `Configured${emailStatus.provider ? ` (${emailStatus.provider})` : ""}`
              : "Unavailable"}
        </p>
        <p>
          <strong>Recipient:</strong>{" "}
          {!preferences
            ? "Checking..."
            : !hasRecipient
            ? "Not set"
            : recipientVerified
              ? "Verified"
              : email.verification_pending
                ? "Verification pending"
                : "Not verified"}
        </p>
        {emailStatus.unavailable_reason && (
          <p>{emailStatus.unavailable_reason}</p>
        )}
        {preferences && !providerConfigured && (
          <p>Email controls are unavailable until an email provider is configured on the backend.</p>
        )}
        {preferences && providerConfigured && !emailCapabilitySupported && (
          <p>Email notifications are not supported for this account.</p>
        )}
      </div>

      <form className="alert-center__email-form" onSubmit={handleSaveRecipient}>
        <label>
          Notification email address
          <input
            type="email"
            autoComplete="email"
            maxLength={254}
            value={address}
            onChange={(event) => setAddressDraft(event.target.value)}
            disabled={!canConfigureEmail || Boolean(busyAction)}
            placeholder="name@example.com"
            required
          />
        </label>
        <div className="alert-center__email-actions">
          <button
            type="submit"
            disabled={!canConfigureEmail || Boolean(busyAction) || !address.trim() || recipientUnchanged}
          >
            {busyAction === "save-recipient" ? "Saving..." : "Save email"}
          </button>
          {hasRecipient && (
            <button type="button" onClick={handleRemoveRecipient} disabled={Boolean(busyAction)}>
              {busyAction === "remove-recipient" ? "Removing..." : "Remove email"}
            </button>
          )}
        </div>
      </form>

      {hasRecipient && !recipientVerified && canConfigureEmail && (
        <div className="alert-center__email-verification">
          <form onSubmit={handleVerify}>
            <label>
              Verification code
              <input
                value={verificationCode}
                onChange={(event) => setVerificationCode(event.target.value)}
                autoComplete="one-time-code"
                maxLength={32}
                disabled={Boolean(busyAction)}
                required
              />
            </label>
            <div className="alert-center__email-actions">
              <button type="submit" disabled={Boolean(busyAction) || !verificationCode.trim()}>
                {busyAction === "verify" ? "Verifying..." : "Verify address"}
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => performEmailAction(
                  "resend",
                  () => api.resendEmailVerification(),
                  (result) => result?.verification_email?.status === "QUEUED"
                    ? "Verification email queued; delivery is not confirmed."
                    : "Verification request submitted."
                )}
              >
                {busyAction === "resend" ? "Requesting..." : "Resend verification"}
              </button>
            </div>
          </form>
        </div>
      )}

      <label className="alert-center__preference-toggle">
        <input
          type="checkbox"
          name="email_enabled"
          checked={preferences?.email_enabled === true}
          disabled={
            !preferences ||
            Boolean(busyAction) ||
            (!canEnableEmail && preferences?.email_enabled !== true)
          }
          onChange={handlePreferenceChange}
        />
        <span>
          <strong>Email electrical alerts</strong>
          <small>
            {!canEnableEmail && preferences?.email_enabled !== true
              ? "Unavailable until a provider is configured and the recipient is verified."
              : emailStatus.enabled === true
                ? "Enabled on the backend."
                : "Saved preference; delivery is currently inactive."}
          </small>
        </span>
      </label>
      <label className="alert-center__preference-toggle">
        <input
          type="checkbox"
          name="email_recovery_enabled"
          checked={preferences?.email_recovery_enabled === true}
          disabled={
            !preferences ||
            Boolean(busyAction) ||
            (!canEnableEmail && preferences?.email_recovery_enabled !== true)
          }
          onChange={handlePreferenceChange}
        />
        <span>
          <strong>Email when an alert is resolved</strong>
          <small>Resolution emails depend on the verified email provider and saved email preference.</small>
        </span>
      </label>

      {canEnableEmail && (
        <button
          className="alert-center__test-email"
          type="button"
          onClick={handleTestEmail}
          disabled={Boolean(busyAction)}
        >
          {busyAction === "test-email" ? "Queueing test..." : "Send test email"}
        </button>
      )}

      {message && <p className="alert-center__success" role="status">{message}</p>}
      {error && <p className="alert-center__error" role="alert">{error}</p>}

      {canConfigureEmail && <EmailDeliveryHistory refreshKey={deliveryRefresh} />}
    </div>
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
            <a href="#alerts-history" onClick={() => setOpen(false)}>View alert history</a>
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
        <EmailPreferences
          preferences={preferences}
          refreshPreferences={refreshPreferences}
        />
      </div>
    </section>
  );
}
