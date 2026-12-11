// Per-channel capabilities and control status.
//
// Capabilities come ONLY from this server-side registry of firmware profiles that have been
// verified on real hardware. A controller cannot grant itself capabilities by claiming them in
// telemetry, and nothing is guessed from channel count or a version prefix.
//
// control_status answers "what does the firmware say the channel is doing / did it trip?".
// It is distinct from reported_contactor_state (GPIO readback) and physical_feedback_state
// (no auxiliary-contact hardware -> always UNKNOWN).

const { config } = require("../config");

// Local copies (services/breakers.js imports this module, so importing it back would be circular).
const iso = (v) => (v ? new Date(v).toISOString() : null);
const isRecent = (v, seconds) => Boolean(v) && Date.now() - new Date(v).getTime() <= seconds * 1000;

const MEASUREMENT_SCOPES = new Set([
  "appliance_outlet",
  "transformer_assembly_ac_input",
  "whole_circuit",
  "bench_test_load",
]);
const ML_MODES = new Set(["enabled", "disabled", "experimental"]);

// Existing tested dual demo firmware (v6/v7/v8): remote ON/OFF with local arming, 30 s max ON,
// no electrical-trip telemetry, no remote protection configuration, no remote reset.
const LEGACY_DUAL_DEMO = Object.freeze({
  profile: "dual-demo-legacy",
  verified: true,
  remote_on_off: true,
  local_arming_required: true,
  fault_telemetry: false,
  fault_events: false,
  protection_config_remote: false,
  protection_config_reported: false,
  remote_fault_reset: false,
  local_fault_reset: null, // not part of this firmware's contract
  requires_fault_state_for_on: false,
  requires_protection_state_for_on: false,
  physical_contact_feedback: false,
});

const UNVERIFIED = Object.freeze({
  profile: "unverified",
  verified: false,
  remote_on_off: null,
  local_arming_required: null,
  fault_telemetry: false,
  fault_events: false,
  protection_config_remote: false,
  protection_config_reported: false,
  remote_fault_reset: false,
  local_fault_reset: null,
  requires_fault_state_for_on: false,
  requires_protection_state_for_on: false,
  physical_contact_feedback: false,
});

// Candidate capabilities. Activation in the registry is held until the exact
// calibrated firmware passes its USB-only hardware preflight and rollout is approved.
// Local limits are enforced by firmware; no remote configuration ACK is invented.
const LOCAL_DUAL_PROTECTION = Object.freeze({
  profile: "dual-protection-local",
  remote_on_off: true,
  local_arming_required: true,
  fault_telemetry: true,
  fault_events: true,
  protection_config_remote: false,
  protection_config_reported: false,
  remote_fault_reset: false,
  local_fault_reset: true,
  requires_fault_state_for_on: true,
  requires_protection_state_for_on: false,
  physical_contact_feedback: false,
});

// Public v12 qualified through exact-image USB startup and local control tests.
// The local endpoint profile still requires the isolated qualification launcher.
const REMOTE_DUAL_CONTROL = Object.freeze({
  ...LOCAL_DUAL_PROTECTION, profile: "remote-protection", local_arming_required: false,
  remote_fault_reset: true, local_fault_reset: false, protection_config_remote: true,
  protection_config_reported: true, requires_protection_state_for_on: true,
  requires_boot_identity: true, continuous_control: true, initial_fixture_limits: true,
});

const profiles = new Map([
  ["pzem-v1-dual-demo-6", LEGACY_DUAL_DEMO],
  ["pzem-v1-dual-demo-7", LEGACY_DUAL_DEMO],
  ["pzem-v1-dual-demo-8", LEGACY_DUAL_DEMO],
  // Supervised public fixture with fixed local limits and local-only fault reset.
  ["pzem-v1-dual-protect-11", Object.freeze({ ...UNVERIFIED, ...LOCAL_DUAL_PROTECTION, verified: true })],
  ["pzem-v1-remote-12", Object.freeze({ ...UNVERIFIED, ...REMOTE_DUAL_CONTROL, verified: true })],
]);

// Add a profile only after Adnan's firmware for that exact version string is verified.
// Tests use this to exercise a protection-capable profile; there is no HTTP route to it.
function registerVerifiedProfile(firmwareVersion, caps) {
  profiles.set(firmwareVersion, Object.freeze({ ...UNVERIFIED, ...caps, verified: true }));
}

function unregisterProfile(firmwareVersion) {
  profiles.delete(firmwareVersion);
}

function firmwareCapabilities(firmwareVersion) {
  return profiles.get(firmwareVersion) || UNVERIFIED;
}

// row: breakers.* (+ c_firmware_version) ; mlAvailable: boolean | null
function channelCapabilities(row, { mlAvailable = null } = {}) {
  const caps = firmwareCapabilities(row.c_firmware_version);
  const mlMode = row.ml_inference || "enabled";
  return {
    firmware_version: row.c_firmware_version ?? null,
    firmware_profile: caps.profile,
    profile_verified: caps.verified,
    remote_on_off: caps.remote_on_off,
    local_arming_required: caps.local_arming_required,
    continuous_control: Boolean(caps.continuous_control),
    fault_telemetry: caps.fault_telemetry,
    fault_events: caps.fault_events,
    protection_config_remote: caps.protection_config_remote,
    protection_config_reported: caps.protection_config_reported,
    remote_fault_reset: caps.remote_fault_reset,
    local_fault_reset: caps.local_fault_reset,
    physical_contact_feedback: caps.physical_contact_feedback,
    measurement_scope: row.measurement_scope || null,
    ml_inference: mlMode,
    ml_available: mlMode === "enabled" ? mlAvailable : false,
  };
}

function serializeControlStatus(row) {
  const tripped = row.fault_state === "TRIPPED";
  let state = "UNKNOWN";
  if (tripped) state = "TRIPPED";
  else if (row.contactor_state === "ON" || row.contactor_state === "OFF") state = row.contactor_state;
  return {
    state,
    fault_code: row.fault_state ? row.fault_code ?? null : null,
    latched: row.fault_latched ?? null,
    fault_event_id: row.fault_event_id ?? null,
    observed_at: tripped ? iso(row.fault_observed_at) : iso(row.contactor_state_at),
    reset_required: row.fault_reset_required ?? null,
    fault_status: row.fault_state || "UNKNOWN", // CLEAR | TRIPPED | UNKNOWN (unsupported/not reported)
    fault_status_source: row.fault_status_source ?? null,
    fault_status_received_at: iso(row.fault_status_received_at),
    fault_status_fresh: Boolean(row.fault_state) && isRecent(row.fault_status_received_at, config().staleAfterSeconds),
    control_enabled: row.control_enabled ?? null,
    control_paused: row.control_paused ?? null,
    control_status_fresh: isRecent(row.control_status_at, config().staleAfterSeconds),
  };
}

// Returns null when ON may proceed, otherwise { code, message, details }.
// Called in addition to the existing online / sensor / stale-measurement gates.
function onBlockedReason(row, latestDesired) {
  if (row.fault_state === "TRIPPED" || row.fault_latched === true) {
    return {
      code: "BREAKER_TRIPPED",
      message: "This breaker has a latched fault. Resolve its cause, then reset it in Settings before switching on.",
      details: { fault_code: row.fault_code ?? null, fault_event_id: row.fault_event_id ?? null },
    };
  }
  const caps = firmwareCapabilities(row.c_firmware_version);
  if (!caps.requires_fault_state_for_on && !caps.requires_protection_state_for_on) return null; // legacy profiles unchanged
  const { staleAfterSeconds } = config();
  if (row.fault_state !== "CLEAR" || row.fault_latched !== false || !isRecent(row.fault_status_received_at, staleAfterSeconds)) {
    return {
      code: "FAULT_STATUS_UNCONFIRMED",
      message: `This firmware must report a fresh, unlatched fault status (within ${staleAfterSeconds} s) before ON`,
    };
  }
  if (caps.requires_boot_identity && (!row.c_control_boot_id || row.control_enabled !== true || !isRecent(row.control_status_at, staleAfterSeconds))) {
    return { code: "CONTROL_NOT_READY", message: "Controls are paused or waiting for a fresh controller connection. Use Settings to enable controls." };
  }
  if (!caps.requires_protection_state_for_on) return null; // local firmware limits have no remote config version
  if (row.protection_applied_version === null || row.protection_applied_version === undefined) {
    return { code: "PROTECTION_CONFIG_UNCONFIRMED", message: "The controller has not confirmed an applied protection configuration" };
  }
  if (!latestDesired || latestDesired.version !== row.protection_applied_version || latestDesired.status !== "APPLIED") {
    return {
      code: "PROTECTION_CONFIG_PENDING",
      message: "The controller must confirm the latest requested protection configuration before ON",
      details: { requested_version: latestDesired?.version ?? null, applied_version: row.protection_applied_version },
    };
  }
  return null;
}

module.exports = {
  LOCAL_DUAL_PROTECTION,
  REMOTE_DUAL_CONTROL,
  MEASUREMENT_SCOPES,
  ML_MODES,
  registerVerifiedProfile,
  unregisterProfile,
  firmwareCapabilities,
  channelCapabilities,
  serializeControlStatus,
  onBlockedReason,
};
