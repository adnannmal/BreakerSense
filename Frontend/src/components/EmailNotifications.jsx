import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { emailDeliveryLabel } from "../utils/systemStatus";
import "./SystemStatus.css";

export default function EmailNotifications() {
  const [prefs, setPrefs] = useState(null);
  const [deliveries, setDeliveries] = useState([]);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [notice, setNotice] = useState("");
  const locked = useRef(false);
  const mounted = useRef(false);
  const requestVersion = useRef(0);
  const load = useCallback(async (signal) => {
    const version = ++requestVersion.current;
    const result = await api.getNotificationPreferences({ signal });
    if (!mounted.current || signal?.aborted || version !== requestVersion.current) return;
    setPrefs(result);
    setError("");
    try {
      const history = await api.getEmailDeliveries({ signal });
      if (!Array.isArray(history?.deliveries)) throw new Error("Email history response is incomplete.");
      if (mounted.current && !signal?.aborted && version === requestVersion.current) { setDeliveries(history.deliveries); setHistoryError(""); }
    } catch (e) {
      if (mounted.current && !signal?.aborted && version === requestVersion.current) setHistoryError(e.message);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const abort = new AbortController();
    const refresh = () => { if (!locked.current) load(abort.signal).catch(e => {
      if (!abort.signal.aborted) setError(e.message);
    }); };
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => { mounted.current = false; abort.abort(); clearInterval(timer); };
  }, [load]);

  async function run(action, message) {
    if (locked.current) return;
    requestVersion.current++;
    locked.current = true; setBusy(true); setError(""); setNotice("");
    try {
      await action();
      if (!mounted.current) return;
      setCode("");
      await load();
      if (mounted.current) setNotice(message);
    } catch (e) { if (mounted.current) setError(e.message); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  const configured = prefs?.email_status?.provider_configured === true;
  const verified = prefs?.email?.verified === true;
  const simulated = prefs?.email_status?.provider === "fake";
  return <section className="system-status" aria-labelledby="email-notifications-heading">
    <h3 id="email-notifications-heading">Email notifications</h3>
    {error && <p role="alert" className="system-status__error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!prefs && <button type="button" disabled={busy} onClick={() => run(() => load(), "Email settings refreshed.")}>Load email settings</button>}
    {prefs && <>
      <p><strong>{configured ? simulated ? "Local simulation — no real email is sent" : "Email service configured" : "Email service unavailable"}</strong></p>
      {!configured && <p>The server needs an email provider and sender configured before verification or delivery is available.</p>}
      {configured && prefs.email_status?.worker_enabled === false && <p role="status">Delivery worker paused: messages remain queued.</p>}
      <p>Recipient: {prefs.email?.address || "None added"} · {verified ? "Verified" : "Not verified"}</p>
      <form onSubmit={e => { e.preventDefault(); run(() => api.setEmailRecipient(address.trim()), "Verification email queued. Enter its code below."); }}>
        <label>Notification email<input type="email" required maxLength={254} autoComplete="email" value={address} onChange={e => setAddress(e.target.value)} disabled={busy || !configured} /></label>
        <button disabled={busy || !configured}>Send verification code</button>
      </form>
      {prefs.email?.verification_pending && <form onSubmit={e => { e.preventDefault(); run(() => api.verifyEmailRecipient(code.trim().toUpperCase()), "Recipient verified. You can now enable email alerts."); }}>
        <label>Verification code<input value={code} onChange={e => setCode(e.target.value)} required pattern="[A-Za-z0-9]{8}" maxLength={8} autoComplete="one-time-code" disabled={busy || !configured} /></label>
        <button disabled={busy || !configured}>Verify recipient</button>
        <button type="button" disabled={busy || !configured} onClick={() => run(() => api.resendEmailVerification(), "New verification code queued; older codes no longer work.")}>Resend code</button>
        <small>Codes expire after 30 minutes. Wait at least 60 seconds between resends.</small>
      </form>}
      <label className="system-status__toggle"><input type="checkbox" checked={prefs.email_status?.enabled === true} disabled={busy || !configured || !verified}
        onChange={e => run(() => api.updateNotificationPreferences({ email_enabled: e.target.checked }), "Email preference saved.")} /> Email warning and fault alerts</label>
      <label className="system-status__toggle"><input type="checkbox" checked={prefs.email_recovery_enabled === true} disabled={busy || !configured || !verified}
        onChange={e => run(() => api.updateNotificationPreferences({ email_recovery_enabled: e.target.checked }), "Recovery preference saved.")} /> Email when warnings clear or faults are reset</label>
      <div className="system-status__buttons">
        <button type="button" disabled={busy || !configured || !verified} onClick={() => run(() => api.sendTestEmail(), simulated ? "Test message queued for local simulation only." : "Test email queued. Check delivery history and your inbox.")}>Queue test email</button>
        <button type="button" disabled={busy || !prefs.email?.address} onClick={() => {
          if (window.confirm("Remove this notification email? Pending messages to it will be cancelled.")) run(() => api.removeEmailRecipient(), "Notification email removed; email alerts disabled.");
        }}>Remove recipient</button>
        <button type="button" disabled={busy} onClick={() => run(() => load(), "Email status refreshed.")}>Refresh email status</button>
      </div>
      <h4>Email delivery history</h4>
      <p>Queued means awaiting processing. Provider acceptance does not confirm inbox receipt.</p>
      {historyError && <p role="alert" className="system-status__error">Could not refresh delivery history: {historyError}</p>}
      {!deliveries.length && !historyError && <p>No email deliveries recorded.</p>}
      <ul>{deliveries.map(d => <li key={d.id}>
        <strong>{d.subject || d.kind}</strong> · {emailDeliveryLabel(d)}<br />
        {d.recipient} · {new Date(d.created_at).toLocaleString()}
        {d.cancelled_reason && <span> · {d.cancelled_reason.replaceAll("_", " ").toLowerCase()}</span>}
        {d.last_error && <span> · {d.last_error}</span>}
      </li>)}</ul>
    </>}
  </section>;
}
