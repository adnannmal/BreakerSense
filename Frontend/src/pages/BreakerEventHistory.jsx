import { useEffect, useState } from "react";
import { api } from "../api";
import "./BreakerEventHistory.css";

function formatTime(value) {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function eventValueLabel(values) {
  if (!values || typeof values !== "object" || Array.isArray(values)) return "";
  const labels = {
    current_a: "Current",
    voltage_v: "Voltage",
    power_w: "Power",
    temperature_c: "Temperature",
    frequency_hz: "Frequency",
    power_factor: "Power factor",
  };
  const units = {
    current_a: "A",
    voltage_v: "V",
    power_w: "W",
    temperature_c: "°C",
    frequency_hz: "Hz",
  };
  return Object.entries(values)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => {
      const number = Number(value);
      const shown = Number.isFinite(number) ? String(value) : "Unavailable";
      return `${labels[key] || key}: ${shown}${units[key] ? ` ${units[key]}` : ""}`;
    })
    .join(" · ");
}

function BreakerEventHistory({ breakerId, capabilities }) {
  const faultEventsSupported = capabilities?.fault_events === true;
  const capabilityReported = typeof capabilities?.fault_events === "boolean";
  const [state, setState] = useState({
    breakerId: "",
    status: "idle",
    events: [],
    error: "",
  });

  useEffect(() => {
    if (!breakerId || !faultEventsSupported) return undefined;

    const controller = new AbortController();
    let active = true;

    api.getBreakerEvents(breakerId, { limit: 20, signal: controller.signal })
      .then((result) => {
        if (result?.breaker_id !== breakerId || !Array.isArray(result.events)) {
          throw new Error("The server returned an unexpected fault-event response.");
        }
        if (active) {
          setState({ breakerId, status: "loaded", events: result.events, error: "" });
        }
      })
      .catch((error) => {
        if (active && error.name !== "AbortError") {
          setState({ breakerId, status: "error", events: [], error: error.message });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [breakerId, faultEventsSupported]);

  if (!breakerId) return null;
  const currentState = state.breakerId === breakerId
    ? state
    : { status: "loading", events: [], error: "" };

  return (
    <section className="breaker-event-history" aria-labelledby="breaker-event-history-heading">
      <div className="breaker-event-history__heading">
        <div>
          <p className="eyebrow">Fault monitoring</p>
          <h2 id="breaker-event-history-heading">Fault event history</h2>
        </div>
      </div>
      {!capabilityReported && (
        <p className="breaker-event-history__message">
          Event support has not been reported by the backend. Fault history is unavailable.
        </p>
      )}
      {capabilities?.fault_events === false && (
        <p className="breaker-event-history__message">
          Fault event history is unavailable because this controller does not report fault events.
        </p>
      )}
      {faultEventsSupported && currentState.status === "loading" && (
        <p className="breaker-event-history__message" role="status">Loading fault events...</p>
      )}
      {faultEventsSupported && currentState.status === "error" && (
        <p className="breaker-event-history__error" role="alert">{currentState.error}</p>
      )}
      {faultEventsSupported && currentState.status === "loaded" && currentState.events.length === 0 && (
        <p className="breaker-event-history__message">
          No fault events have been recorded for this breaker.
        </p>
      )}
      {faultEventsSupported && currentState.status === "loaded" && currentState.events.length > 0 && (
        <ol className="breaker-event-history__list">
          {currentState.events.map((event) => {
            const controllerClockKnown = event.clock_known === true;
            const occurredAt = controllerClockKnown ? event.occurred_at : null;
            const measured = eventValueLabel(event.measured);
            const limit = eventValueLabel(event.limit);
            return (
              <li className="breaker-event-history__item" key={event.id ?? event.event_id}>
                <div className="breaker-event-history__item-heading">
                  <strong>{event.event_type || "Fault event"}</strong>
                  {event.fault_code && <span>{event.fault_code}</span>}
                </div>
                <p>
                  {occurredAt
                    ? `Occurred ${formatTime(event.occurred_at)}`
                    : `Received ${formatTime(event.received_at)}; controller event time unavailable`}
                </p>
                {event.status_effect && <p>Status effect: {event.status_effect}</p>}
                {measured && <p>Measured: {measured}</p>}
                {limit && <p>Limit: {limit}</p>}
                {event.output_cause && <p>Output cause: {event.output_cause}</p>}
                {event.reported_output_state && <p>Reported output: {event.reported_output_state}</p>}
                <p>
                  Latch state: {event.latched === true
                    ? "Latched"
                    : event.latched === false
                      ? "Firmware reports not latched"
                      : "Unknown / not reported"}
                </p>
                {event.delayed && (
                  <p>Event arrived late{event.delivery_delay_seconds != null
                    ? ` (${event.delivery_delay_seconds} seconds)`
                    : ""}.</p>
                )}
                {event.protection_config_version != null && (
                  <p>Protection config version: {event.protection_config_version}</p>
                )}
                {event.reason && <p>Reason: {event.reason}</p>}
                {event.id != null && <code>Event record ID: {event.id}</code>}
                {event.event_id && <code>Device event ID: {event.event_id}</code>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export default BreakerEventHistory;
