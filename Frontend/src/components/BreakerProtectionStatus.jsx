import { useEffect, useState } from "react";
import { api } from "../api";
import { reportedBreakerState } from "../utils/systemStatus";
import { isBoundedFirmware } from "../utils/breakerControl";
import "./SystemStatus.css";

export default function BreakerProtectionStatus({ breaker }) {
  const [details, setDetails] = useState(null);
  const id = breaker?.breaker_id;
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading) return;
      loading = true;
      const [events, config] = await Promise.allSettled([
        api.getBreakerEvents(id, { signal: abort.signal }),
        api.getProtectionConfig(id, { signal: abort.signal }),
      ]);
      if (!abort.signal.aborted) setDetails({ id,
        events: events.status === "fulfilled" ? events.value.events : null,
        config: config.status === "fulfilled" ? config.value : null,
        error: [events, config].filter(r => r.status === "rejected").map(r => r.reason.message).join(" "),
      });
      loading = false;
    }
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => { abort.abort(); clearInterval(timer); };
  }, [id]);
  if (!breaker) return null;
  const state = reportedBreakerState(breaker);
  const caps = breaker.capabilities;
  const status = breaker.control_status;
  const current = details?.id === id ? details : null;
  const config = current?.config;
  const settings = config?.applied?.settings;
  return <section className={`system-status${state === "TRIPPED" ? " system-status--tripped" : ""}`} aria-labelledby="protection-status-heading">
    <h3 id="protection-status-heading">Controller and protection</h3>
    <dl>
      <dt>Reported state</dt><dd>{state}</dd>
      <dt>Fault status</dt><dd>{status?.fault_status || "UNKNOWN"}{status?.fault_code ? ` · ${status.fault_code.replaceAll("_", " ")}` : ""}{status?.fault_status_fresh === false && " · not recently reported"}</dd>
      <dt>Fault latch</dt><dd>{status?.latched === true ? "Latched — local reset required" : status?.latched === false ? "Not latched" : "Unknown / not reported"}</dd>
      <dt>Contact position</dt><dd>{breaker.physical_feedback_state || "UNKNOWN"} — independent feedback</dd>
      <dt>Firmware</dt><dd>{caps?.firmware_version || "Unknown"} · {caps?.profile_verified === true ? "Verified profile" : "Unverified profile"}</dd>
      <dt>Local arming</dt><dd>{caps?.local_arming_required === true ? "Required; current arm state is not reported" : "Unknown / not reported"}</dd>
      <dt>Protection settings</dt><dd>{config?.remote_configuration_supported ? `Requested ${config.requested?.version ?? "none"} (${config.requested?.status || "none"}); applied ${config.applied_version ?? "unknown"}; ${config.in_sync === true ? "in sync" : "not confirmed in sync"}` : "Configured in firmware or unsupported; limits are not reported here"}</dd>
      <dt>Measurement scope</dt><dd>{caps?.measurement_scope === "transformer_assembly_ac_input" ? "Transformer assembly AC input, including losses" : caps?.measurement_scope?.replaceAll("_", " ") || "Not specified"}</dd>
    </dl>
    {isBoundedFirmware(caps?.firmware_version) && <p>Local arm: hold BOOT for 3 seconds, then release. Arming lasts 5 minutes; each ON lasts at most 30 seconds, with a 5-second OFF cooldown. Current arm state is not reported.</p>}
    {settings && <p>Applied limits: {Object.entries(settings).map(([name, value]) => `${name.replaceAll("_", " ")}: ${value}`).join(" · ")}</p>}
    {config?.requested?.failure_reason && <p role="alert">Settings rejected: {config.requested.failure_reason}</p>}
    {state === "TRIPPED" && <p role="alert">Inspect the circuit and remove the fault before a local reset. Reset does not turn the output ON; rearm separately.</p>}
    <p>Notification warning thresholds are separate from firmware trip limits. Acknowledging an alert does not reset a fault.</p>
    <h4>Recent controller events</h4>
    {current?.error && <p role="alert" className="system-status__error">Could not refresh controller details: {current.error}</p>}
    {!current && <p>Loading controller events…</p>}
    {Array.isArray(current?.events) && !current.events.length && <p>No controller events recorded.</p>}
    <ul>{Array.isArray(current?.events) && current.events.map(event => <li key={event.event_id}>
      {event.event_type.replaceAll("_", " ")} {event.fault_code?.replaceAll("_", " ")}
      {event.reason && ` · ${event.reason}`} · {event.occurred_at ? new Date(event.occurred_at).toLocaleString() : "Device clock unknown"}
      {event.status_effect && ` · ${event.status_effect.replaceAll("_", " ").toLowerCase()}`}
    </li>)}</ul>
  </section>;
}
