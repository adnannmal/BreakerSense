export function reportedBreakerState(breaker) {
  const s = breaker?.control_status;
  if (s?.state === "TRIPPED" || s?.fault_status === "TRIPPED" || s?.latched === true) return "TRIPPED";
  const value = s?.state ?? breaker?.reported_contactor_state;
  return ["ON", "OFF"].includes(value) ? value : "UNKNOWN";
}

export function protectionOnBlock(breaker) {
  if (reportedBreakerState(breaker) === "TRIPPED") return breaker?.capabilities?.remote_fault_reset ? "Fault latched. Resolve the cause, then reset it in Settings." : "Latched fault: inspect the circuit and reset it locally before rearming.";
  const cfg = breaker?.protection_config;
  if (cfg?.remote_configuration_supported && cfg.requested_version != null && cfg.in_sync !== true) {
    return `Protection settings ${cfg.requested_status?.toLowerCase() || "not confirmed"}; ON requires the latest settings to be applied.`;
  }
  if (breaker?.capabilities?.fault_telemetry === true &&
      (breaker.control_status?.fault_status !== "CLEAR" || breaker.control_status?.latched !== false || breaker.control_status?.fault_status_fresh === false)) {
    return "Waiting for a clear, unlatched controller fault report.";
  }
  return "";
}

export function emailDeliveryLabel(delivery) {
  if (delivery?.provider === "fake" && delivery.status === "SENT") return "Simulated acceptance — no email sent";
  return ({ PENDING: "Queued", SENDING: "Sending", SENT: "Provider accepted — check inbox",
    FAILED: "Failed", CANCELLED: "Cancelled" })[delivery?.status] || "Unknown";
}

export function alertKindLabel(alert) {
  return alert?.alert_kind === "FAULT" || alert?.metric === "fault"
    ? `Controller fault${alert.fault_code ? ` · ${alert.fault_code.replaceAll("_", " ").toLowerCase()}` : ""}`
    : `${alert?.metric || "Electrical"} warning`;
}

export function mlAllowed(breaker) {
  return breaker?.capabilities?.measurement_scope !== "transformer_assembly_ac_input" &&
    !["disabled", "experimental"].includes(breaker?.capabilities?.ml_inference);
}
