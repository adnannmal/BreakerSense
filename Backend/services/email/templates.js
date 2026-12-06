// Plain-text email bodies. Deliberately factual:
// - warning (threshold) emails and electrical trip emails have different subjects;
// - the output state is what the controller REPORTED; physical contact position is never claimed;
// - no appliance/classifier labels (they are heuristic and may be disabled for a channel);
// - values, limits, units and protection-config version are the ones recorded at occurrence.

const FAULT_LABELS = {
  OVER_CURRENT: "Over-current",
  OVER_VOLTAGE: "Over-voltage",
  UNDER_VOLTAGE: "Under-voltage",
  OVER_POWER: "Over-power",
  OVER_TEMPERATURE: "Over-temperature",
  SENSOR_FAILURE: "Sensor failure",
  OTHER: "Other fault",
};

const UNITS = { current_a: "A", voltage_v: "V", power_w: "W", temperature_c: "°C" };
const NAMES = { current_a: "Current", voltage_v: "Voltage", power_w: "Power", temperature_c: "Temperature" };

const iso = (v) => (v ? new Date(v).toISOString() : "unknown");

function where(ctx) {
  const name = ctx.breaker_name || ctx.breaker_id;
  const panel = ctx.panel_name ? `${ctx.panel_name} / ` : "";
  return `${panel}${name} (controller ${ctx.controller_id}, channel ${ctx.channel_number})`;
}

function locationLines(ctx) {
  return [
    `Panel: ${ctx.panel_name || "not assigned"}`,
    `Breaker: ${ctx.breaker_name || ctx.breaker_id} (${ctx.breaker_id})`,
    `Controller / channel: ${ctx.controller_id} / ${ctx.channel_number}`,
  ];
}

const FOOTER = [
  "",
  "Reported output state is what the controller reported for its output pin. BreakerSense has no",
  "contact-feedback hardware, so the physical contact position is not measured.",
  "Manage email notifications in the BreakerSense dashboard.",
];

function warningEmail(ctx, alert, transition) {
  const metric = alert.metric;
  const unit = alert.unit || { current: "A", voltage: "V", power: "W", temperature: "°C" }[metric] || "";
  const label = { current: "Current", voltage: "Voltage", power: "Power", temperature: "Temperature" }[metric] || metric;
  if (transition === "RESOLVED") {
    return {
      subject: `[BreakerSense] Warning cleared: ${label} back within limit on ${ctx.breaker_name || ctx.breaker_id}`,
      text: [
        `The ${label.toLowerCase()} warning on ${where(ctx)} has cleared.`,
        "",
        ...locationLines(ctx),
        `Warning limit: ${alert.threshold_value}${unit} (dashboard warning setting, not an electrical trip limit)`,
        `Peak observed: ${alert.observed_value}${unit}`,
        `Warning opened: ${iso(alert.last_occurrence_at || alert.created_at)}`,
        `Cleared: ${iso(alert.resolved_at)}`,
        "",
        "A cleared warning does not mean a fault latch was reset or that an output was switched.",
        ...FOOTER,
      ].join("\n"),
    };
  }
  return {
    subject: `[BreakerSense] Warning: ${label} above limit on ${ctx.breaker_name || ctx.breaker_id}`,
    text: [
      `${label} on ${where(ctx)} stayed above its warning limit.`,
      "",
      ...locationLines(ctx),
      `Observed: ${alert.observed_value}${unit}`,
      `Warning limit: ${alert.threshold_value}${unit} (dashboard warning setting, not an electrical trip limit)`,
      `Severity: ${alert.severity}`,
      `Detected by the server at: ${iso(alert.created_at)}`,
      `Reported output state: ${ctx.reported_output_state || "UNKNOWN"}`,
      "",
      "This is a WARNING. BreakerSense did not trip or switch anything because of it.",
      ...FOOTER,
    ].join("\n"),
  };
}

function valuesLine(obj) {
  if (!obj || typeof obj !== "object") return "not reported";
  const parts = Object.entries(obj).map(([k, v]) => `${NAMES[k] || k} ${v}${UNITS[k] || ""}`);
  return parts.length ? parts.join(", ") : "not reported";
}

function faultEmail(ctx, ev, transition) {
  const reason = FAULT_LABELS[ev.fault_code] || ev.fault_code || "Fault";
  const occurred = ev.occurred_at ? iso(ev.occurred_at) : `unknown (controller clock not set; boot ${ev.boot_id || "?"}, uptime ${ev.uptime_ms ?? "?"} ms)`;
  const delayed = ev.delayed
    ? [`DELAYED REPORT: received ${Math.round(Number(ev.delivery_delay_seconds))} s after it occurred (controller was offline or retrying).`, ""]
    : [];
  const ordering = ev.status_effect === "STALE"
    ? ["A newer status was already reported for this channel, so this event is recorded as history only.", ""]
    : ev.status_effect === "UNORDERED"
      ? ["The order of this event relative to the current status could not be determined (clock unknown, different boot); it is recorded as history.", ""]
      : [];

  if (transition === "FAULT_RESET") {
    return {
      subject: `[BreakerSense] Fault reset reported on ${ctx.breaker_name || ctx.breaker_id}`,
      text: [
        `The controller reported that the latched fault on ${where(ctx)} was reset.`,
        "",
        ...delayed,
        ...ordering,
        ...locationLines(ctx),
        `Occurred: ${occurred}`,
        `Received: ${iso(ev.received_at)}`,
        `Reported output state: ${ev.reported_output_state || "UNKNOWN"}`,
        `Fault latched: ${ev.latched === null || ev.latched === undefined ? "unknown" : ev.latched ? "yes" : "no"}`,
        "",
        "A reset clears the latch only. The output stays as reported until it is switched ON separately.",
        ...FOOTER,
      ].join("\n"),
    };
  }
  return {
    subject: `[BreakerSense] TRIPPED: ${reason} on ${ctx.breaker_name || ctx.breaker_id}${ev.delayed ? " (delayed report)" : ""}`,
    text: [
      `The controller tripped ${where(ctx)}: ${reason}.`,
      "",
      ...delayed,
      ...ordering,
      ...locationLines(ctx),
      `Fault reason: ${reason} (${ev.fault_code})`,
      `Measured at trip: ${valuesLine(ev.measured)}`,
      `Trip limit: ${valuesLine(ev.limit_values)}`,
      `Protection config version: ${ev.protection_config_version ?? "not reported"}`,
      `Occurred: ${occurred}`,
      `Received: ${iso(ev.received_at)}`,
      `Reported output state: ${ev.reported_output_state || "UNKNOWN"}`,
      `Fault latched: ${ev.latched === null || ev.latched === undefined ? "unknown" : ev.latched ? "yes (reset required at the controller)" : "no"}`,
      ...FOOTER,
    ].join("\n"),
  };
}

function verificationEmail(code, minutes) {
  return {
    subject: "[BreakerSense] Confirm this address for notifications",
    text: [
      "Someone asked BreakerSense to send breaker notifications to this address.",
      "",
      `Confirmation code: ${code}`,
      "",
      `Enter it in the BreakerSense dashboard within ${minutes} minutes. If this wasn't you, ignore this email;`,
      "no notifications will be sent to this address unless the code is entered.",
    ].join("\n"),
  };
}

function testEmail() {
  return {
    subject: "[BreakerSense] Test notification",
    text: [
      "This is a test email from BreakerSense. Email notifications are set up for this address.",
      "",
      "No breaker event occurred.",
    ].join("\n"),
  };
}

module.exports = { warningEmail, faultEmail, verificationEmail, testEmail, FAULT_LABELS };
