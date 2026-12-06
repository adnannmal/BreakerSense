// Controller events (contract v0), control_status, capabilities and protection configuration.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startHarness } = require("../../test-support/harness");
const { registerVerifiedProfile, unregisterProfile } = require("../../services/controlStatus");

let h, owner, other, key, otherKey;

const reading = (channel_index, power_w, extra = {}) => ({
  channel_index, voltage_v: 120, current_a: power_w / 120, power_w, energy_kwh: 1, frequency_hz: 60,
  power_factor: 1, sensor_ok: true, reported_output_state: "OFF", ...extra,
});
let seq = 1000;
const telemetry = (k, id, channels, extra = {}) => h.telemetry(k, { controller_id: id, sequence: seq++, channels, ...extra });
const events = (k, id, list) => h.request("POST", "/api/device/v1/events", { apiKey: k, body: { controller_id: id, events: list } });
const breaker = async (id, token = owner.token) => (await h.request("GET", `/api/breakers/${id}`, { token })).body;
const trip = (event_id, extra = {}) => ({
  event_id, channel_index: 2, event_type: "FAULT_TRIPPED", fault_code: "OVER_CURRENT",
  occurred_at: new Date().toISOString(), boot_id: "boot-a", uptime_ms: 50_000,
  measured: { current_a: 0.45 }, limit: { current_a: 0.3 }, reported_output_state: "OFF", latched: true,
  protection_config_version: 1, ...extra,
});

before(async () => {
  h = await startHarness();
  owner = await h.registerUser();
  other = await h.registerUser();
  key = await h.addDevice(owner.token, "ev-ctrl");
  await h.addBreaker(owner.token, "ev-ctrl", "ev-ctrl-ch2", 2, { name: "Bench" });
  otherKey = await h.addDevice(other.token, "ev-other");
  await h.addBreaker(other.token, "ev-other", "ev-other-ch2", 2);
  await telemetry(key, "ev-ctrl", [reading(1, 0), reading(2, 0)], { firmware_version: "pzem-v1-dual-demo-8" });
});
after(async () => h && h.close());

test("legacy demo firmware: honest capabilities, UNKNOWN fault status, existing fields unchanged", async () => {
  const b = await breaker("ev-ctrl-ch2");
  assert.equal(b.capabilities.firmware_profile, "dual-demo-legacy");
  assert.equal(b.capabilities.remote_on_off, true);
  assert.equal(b.capabilities.fault_telemetry, false);
  assert.equal(b.capabilities.protection_config_remote, false);
  assert.equal(b.capabilities.remote_fault_reset, false);
  assert.equal(b.control_status.state, "OFF");
  assert.equal(b.control_status.fault_status, "UNKNOWN");
  assert.equal(b.control_status.latched, null, "unknown is not 'healthy'");
  assert.equal(b.physical_feedback_state, "UNKNOWN");
  assert.equal(b.reported_contactor_state, "OFF");
  assert.deepEqual(Object.keys(b.thresholds).sort(), ["current_threshold", "power_threshold", "temperature_threshold", "voltage_threshold"]);
  assert.equal(b.warning_limits.applies_to, "notifications_only");
  assert.equal(b.protection_config.remote_configuration_supported, false);

  // Unknown/probe firmware claims nothing, even if it sends fault fields.
  await telemetry(otherKey, "ev-other", [reading(1, 0, { fault_state: "CLEAR", fault_latched: false })], { firmware_version: "pzem-v1-dual-6-wifi-probe" });
  const o = await breaker("ev-other", other.token);
  assert.equal(o.capabilities.profile_verified, false);
  assert.equal(o.capabilities.remote_on_off, null);
  assert.equal(o.capabilities.fault_telemetry, false);
});

test("event validation: size, count, enums, units, clock-unknown context", async () => {
  assert.equal((await events(key, "ev-ctrl", [])).status, 400);
  assert.equal((await events(key, "ev-ctrl", Array.from({ length: 21 }, (_, i) => trip(`x-${i}`)))).status, 400);
  assert.equal((await events(key, "ev-ctrl", [trip("same"), trip("same")])).status, 400);
  const bad = await events(key, "ev-ctrl", [
    trip("bad-1", { fault_code: "MELTED" }),
    trip("bad-2", { measured: { current_ma: 450 } }),
    trip("bad-3", { measured: { current_a: -1 } }),
    trip("bad-4", { occurred_at: null, boot_id: null }),
    trip("bad-5", { surprise: 1 }),
    { event_id: "bad-6", channel_index: 9, event_type: "FAULT_TRIPPED" },
    trip("bad-7", { occurred_at: new Date(Date.now() + 3600_000).toISOString() }),
  ]);
  assert.equal(bad.status, 200);
  assert.deepEqual(bad.body.results.map((r) => r.result), Array(7).fill("INVALID"));
  assert.equal((await h.q(`SELECT COUNT(*)::int n FROM device_events WHERE event_id LIKE 'bad-%'`))[0].n, 0);
  const unauth = await h.request("POST", "/api/device/v1/events", { apiKey: otherKey, body: { controller_id: "ev-ctrl", events: [trip("spoof")] } });
  assert.equal(unauth.status, 401);
});

test("actual trip: TRIPPED + latched while output OFF and contact UNKNOWN; ON refused; ack does not clear it", async () => {
  const r = await events(key, "ev-ctrl", [trip("trip-1")]);
  assert.equal(r.status, 200);
  assert.equal(r.body.results[0].result, "ACCEPTED");
  assert.equal(r.body.results[0].breaker_id, "ev-ctrl-ch2");
  assert.equal(r.body.results[0].status_effect, "APPLIED");

  const b = await breaker("ev-ctrl-ch2");
  assert.equal(b.control_status.state, "TRIPPED");
  assert.equal(b.control_status.latched, true);
  assert.equal(b.control_status.fault_code, "OVER_CURRENT");
  assert.equal(b.control_status.fault_event_id, "trip-1");
  assert.equal(b.reported_contactor_state, "OFF");
  assert.equal(b.physical_feedback_state, "UNKNOWN");
  // Channel 1 is untouched.
  assert.equal((await breaker("ev-ctrl")).control_status.fault_status, "UNKNOWN");

  const alerts = await h.request("GET", "/alerts?breaker_id=ev-ctrl-ch2", { token: owner.token });
  assert.equal(alerts.body.length, 1);
  assert.equal(alerts.body[0].metric, "fault");
  assert.equal(alerts.body[0].alert_kind, "FAULT");
  assert.equal(Number(alerts.body[0].observed_value), 0.45);
  assert.equal(Number(alerts.body[0].threshold_value), 0.3);
  assert.equal(alerts.body[0].protection_config_version, 1);

  await telemetry(key, "ev-ctrl", [reading(2, 0)]);
  const on = await h.request("POST", "/api/breakers/ev-ctrl-ch2/commands", { token: owner.token, body: { action: "ON" } });
  assert.equal(on.status, 409);
  assert.equal(on.body.error.code, "BREAKER_TRIPPED");
  const off = await h.request("POST", "/api/breakers/ev-ctrl-ch2/commands", { token: owner.token, body: { action: "OFF" } });
  assert.equal(off.status, 202, "OFF is always allowed");

  await h.request("PUT", `/alerts/${alerts.body[0].id}/acknowledge`, { token: owner.token });
  assert.equal((await breaker("ev-ctrl-ch2")).control_status.state, "TRIPPED", "acknowledging a message does not clear an electrical fault");
  assert.equal((await h.request("POST", "/api/breakers/ev-ctrl-ch2/reset", { token: owner.token, body: {} })).status, 404, "no remote reset exists");
});

test("duplicate and conflicting event ids; other owners cannot be affected", async () => {
  const dup = await events(key, "ev-ctrl", [trip("trip-1")]);
  // occurred_at differs from the stored one -> CONFLICT; identical resend -> DUPLICATE
  assert.equal(dup.body.results[0].result, "CONFLICT");
  const [stored] = await h.q(`SELECT occurred_at FROM device_events WHERE event_id = 'trip-1'`);
  const same = await events(key, "ev-ctrl", [trip("trip-1", { occurred_at: new Date(stored.occurred_at).toISOString() })]);
  assert.equal(same.body.results[0].result, "DUPLICATE");
  assert.equal((await h.q(`SELECT COUNT(*)::int n FROM device_events WHERE event_id = 'trip-1'`))[0].n, 1);

  // The same event_id from a different controller is a different event, mapped to ITS breaker.
  const theirs = await events(otherKey, "ev-other", [trip("trip-1", { boot_id: "other-boot" })]);
  assert.equal(theirs.body.results[0].breaker_id, "ev-other-ch2");
  assert.equal((await breaker("ev-ctrl-ch2")).control_status.fault_event_id, "trip-1");
  const mine = await h.request("GET", "/api/breakers/ev-ctrl-ch2/events", { token: owner.token });
  assert.ok(mine.body.events.every((e) => e.controller_id === "ev-ctrl"));
  assert.equal((await h.request("GET", "/api/breakers/ev-other-ch2/events", { token: owner.token })).status, 404);

  const unassigned = await events(key, "ev-ctrl", [trip("ch5", { channel_index: 5 })]);
  assert.equal(unassigned.body.results[0].result, "ACCEPTED");
  assert.equal(unassigned.body.results[0].status_effect, "CHANNEL_NOT_ASSIGNED");
});

test("stale and unordered events are history only; reset clears the latch but does not turn ON", async () => {
  // Reset later in the same boot
  const reset = await events(key, "ev-ctrl", [{
    event_id: "reset-1", channel_index: 2, event_type: "FAULT_RESET", occurred_at: new Date().toISOString(),
    boot_id: "boot-a", uptime_ms: 60_000, reported_output_state: "OFF", latched: false,
  }]);
  assert.equal(reset.body.results[0].status_effect, "APPLIED");
  let b = await breaker("ev-ctrl-ch2");
  assert.equal(b.control_status.state, "OFF");
  assert.equal(b.control_status.latched, false);
  assert.equal(b.reported_contactor_state, "OFF", "reset does not energize the output");
  const open = await h.request("GET", "/alerts?breaker_id=ev-ctrl-ch2", { token: owner.token });
  assert.equal(open.body.length, 0, "fault incident resolved by the reset");

  // A delayed trip from EARLIER in the same boot arrives after the reset -> STALE
  const stale = await events(key, "ev-ctrl", [trip("trip-old", { uptime_ms: 55_000, occurred_at: null })]);
  assert.equal(stale.body.results[0].status_effect, "STALE");
  b = await breaker("ev-ctrl-ch2");
  assert.equal(b.control_status.state, "OFF", "stale TRIPPED cannot overwrite newer state");
  const [hist] = await h.q(`SELECT resolved, resolved_reason FROM alerts WHERE device_event_id = (SELECT id FROM device_events WHERE event_id = 'trip-old')`);
  assert.equal(hist.resolved, true);
  assert.equal(hist.resolved_reason, "SUPERSEDED_BY_NEWER_STATUS");

  // Different boot, clock unknown -> order cannot be determined
  const unordered = await events(key, "ev-ctrl", [trip("trip-boot-b", { occurred_at: null, boot_id: "boot-b", uptime_ms: 10 })]);
  assert.equal(unordered.body.results[0].status_effect, "UNORDERED");
  assert.equal((await breaker("ev-ctrl-ch2")).control_status.state, "OFF");
  const [ev] = (await h.request("GET", "/api/breakers/ev-ctrl-ch2/events?type=FAULT_TRIPPED", { token: owner.token })).body.events;
  assert.equal(ev.event_id, "trip-boot-b");
  assert.equal(ev.occurred_at, null, "no occurrence time is fabricated");
  assert.equal(ev.clock_known, false);
  assert.ok(ev.received_at);
  // An unordered trip still needs attention: it is an open incident, but not the live status.
  await events(key, "ev-ctrl", [{ event_id: "reset-b", channel_index: 2, event_type: "FAULT_RESET", occurred_at: null, boot_id: "boot-b", uptime_ms: 20, latched: false }]);
});

test("delayed delivery is flagged; manual OFF and demo timeout never become trip incidents", async () => {
  const before = (await h.q(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ev-ctrl-ch2'`))[0].n;
  const r = await events(key, "ev-ctrl", [
    { event_id: "timeout-1", channel_index: 2, event_type: "DEMO_TIMEOUT_OFF", occurred_at: new Date().toISOString(), reported_output_state: "OFF" },
    { event_id: "manual-1", channel_index: 2, event_type: "OUTPUT_CHANGED", output_cause: "REMOTE_COMMAND", occurred_at: new Date().toISOString(), reported_output_state: "OFF" },
    { event_id: "late-1", channel_index: 2, event_type: "OUTPUT_CHANGED", output_cause: "LOCAL_BUTTON", occurred_at: new Date(Date.now() - 600_000).toISOString(), reported_output_state: "ON" },
  ]);
  assert.deepEqual(r.body.results.map((x) => x.result), ["ACCEPTED", "ACCEPTED", "ACCEPTED"]);
  assert.deepEqual(r.body.results.map((x) => x.status_effect), ["HISTORY_ONLY", "HISTORY_ONLY", "HISTORY_ONLY"]);
  assert.equal((await h.q(`SELECT COUNT(*)::int n FROM alerts WHERE breaker_id = 'ev-ctrl-ch2'`))[0].n, before);
  const [late] = await h.q(`SELECT delayed, delivery_delay_seconds FROM device_events WHERE event_id = 'late-1'`);
  assert.equal(late.delayed, true);
  assert.ok(Number(late.delivery_delay_seconds) >= 599);
  const [fresh] = await h.q(`SELECT delayed FROM device_events WHERE event_id = 'timeout-1'`);
  assert.equal(fresh.delayed, false);
});

test("telemetry fault fields drive control_status only when current", async () => {
  const now = Date.now();
  await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "TRIPPED", fault_code: "OVER_POWER", fault_latched: true })], { recorded_at: new Date(now).toISOString() });
  assert.equal((await breaker("ev-ctrl-ch2")).control_status.state, "TRIPPED");
  // An older packet saying CLEAR must not clear it
  await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "CLEAR", fault_latched: false })], { recorded_at: new Date(now - 5000).toISOString() });
  assert.equal((await breaker("ev-ctrl-ch2")).control_status.state, "TRIPPED");
  await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "CLEAR", fault_latched: false })], { recorded_at: new Date(now + 1000).toISOString() });
  const b = await breaker("ev-ctrl-ch2");
  assert.equal(b.control_status.state, "OFF");
  assert.equal(b.control_status.fault_status, "CLEAR");
  assert.equal(b.control_status.fault_status_source, "telemetry");
  await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "CLEAR", fault_latched: false, protection_config_version: 7 })]);
  assert.equal((await breaker("ev-ctrl-ch2")).protection_config.applied_version, null, "legacy firmware cannot claim an applied protection config");
  const bad = await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "TRIPPED" })]);
  assert.equal(bad.status, 400, "TRIPPED needs a fault_code");
});

test("protection config: refused for legacy firmware; desired stays pending until the firmware acknowledges", async () => {
  const legacy = await h.request("PUT", "/api/breakers/ev-ctrl-ch2/protection-config", { token: owner.token, body: { settings: { current_a_max: 0.3 } } });
  assert.equal(legacy.status, 409);
  assert.equal(legacy.body.error.code, "PROTECTION_CONFIG_UNSUPPORTED");

  registerVerifiedProfile("test-protection-profile", {
    profile: "test-protection", remote_on_off: true, fault_telemetry: true, fault_events: true,
    protection_config_remote: true, protection_config_reported: true, requires_protection_state_for_on: true,
  });
  try {
    await telemetry(key, "ev-ctrl", [reading(1, 0), reading(2, 0)], { firmware_version: "test-protection-profile" });
    const invalid = await h.request("PUT", "/api/breakers/ev-ctrl-ch2/protection-config", { token: owner.token, body: { settings: { current_a_max: -1 } } });
    assert.equal(invalid.status, 400);
    const put = await h.request("PUT", "/api/breakers/ev-ctrl-ch2/protection-config", { token: owner.token, body: { settings: { current_a_max: 0.3 } } });
    assert.equal(put.status, 202);
    assert.equal(put.body.requested.version, 1);
    assert.equal(put.body.requested.status, "PENDING");
    assert.equal(put.body.applied_version, null, "saving a row did not change a physical limit");
    assert.equal(put.body.in_sync, false);

    // Fresh CLEAR status but config not applied -> ON refused
    await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "CLEAR", fault_latched: false })]);
    let on = await h.request("POST", "/api/breakers/ev-ctrl-ch2/commands", { token: owner.token, body: { action: "ON" } });
    assert.equal(on.status, 409);
    assert.equal(on.body.error.code, "PROTECTION_CONFIG_UNCONFIRMED");

    const poll = await h.request("POST", "/api/device/v1/commands/poll", { apiKey: key, body: { controller_id: "ev-ctrl" } });
    assert.deepEqual(poll.body.protection_configs, [{ channel_index: 2, version: 1, settings: { current_a_max: 0.3 } }]);

    const wrong = await events(key, "ev-ctrl", [{ event_id: "cfg-9", channel_index: 2, event_type: "PROTECTION_CONFIG_APPLIED", protection_config_version: 9, occurred_at: new Date().toISOString() }]);
    assert.equal(wrong.body.results[0].protection_config, "NO_MATCHING_REQUEST");
    const ack = await events(key, "ev-ctrl", [{ event_id: "cfg-1", channel_index: 2, event_type: "PROTECTION_CONFIG_APPLIED", protection_config_version: 1, occurred_at: new Date().toISOString() }]);
    assert.equal(ack.body.results[0].protection_config, "APPLIED");
    const cfg = await h.request("GET", "/api/breakers/ev-ctrl-ch2/protection-config", { token: owner.token });
    assert.equal(cfg.body.applied_version, 1);
    assert.equal(cfg.body.in_sync, true);

    await telemetry(key, "ev-ctrl", [reading(2, 0, { fault_state: "CLEAR", fault_latched: false, protection_config_version: 1 })]);
    on = await h.request("POST", "/api/breakers/ev-ctrl-ch2/commands", { token: owner.token, body: { action: "ON" } });
    assert.equal(on.status, 202, JSON.stringify(on.body));

    // A newer request makes ON wait again until v2 is applied
    await h.request("PUT", "/api/breakers/ev-ctrl-ch2/protection-config", { token: owner.token, body: { settings: { current_a_max: 0.25 } } });
    on = await h.request("POST", "/api/breakers/ev-ctrl-ch2/commands", { token: owner.token, body: { action: "ON" } });
    assert.equal(on.body.error.code, "PROTECTION_CONFIG_PENDING");
    const rej = await events(key, "ev-ctrl", [{ event_id: "cfg-2", channel_index: 2, event_type: "PROTECTION_CONFIG_REJECTED", protection_config_version: 2, reason: "below meter resolution", occurred_at: new Date().toISOString() }]);
    assert.equal(rej.body.results[0].protection_config, "APPLIED");
    const after = await h.request("GET", "/api/breakers/ev-ctrl-ch2/protection-config", { token: owner.token });
    assert.equal(after.body.requested.status, "REJECTED");
    assert.equal(after.body.requested.failure_reason, "below meter resolution");
    assert.equal(after.body.applied_version, 1);
  } finally {
    unregisterProfile("test-protection-profile");
    await telemetry(key, "ev-ctrl", [reading(1, 0)], { firmware_version: "pzem-v1-dual-demo-8" });
  }
});

test("legacy demo profile ON is unchanged when the new fields are absent", async () => {
  const k = await h.addDevice(owner.token, "ev-legacy");
  await telemetry(k, "ev-legacy", [reading(1, 0)], { firmware_version: "pzem-v1-dual-demo-8" });
  const on = await h.request("POST", "/api/breakers/ev-legacy/commands", { token: owner.token, body: { action: "ON" } });
  assert.equal(on.status, 202);
  const poll = await h.request("POST", "/api/device/v1/commands/poll", { apiKey: k, body: { controller_id: "ev-legacy" } });
  assert.equal(poll.body.protection_configs, undefined, "no new keys for legacy firmware");
});

test("ML mode and measurement scope are per breaker and remove classifier labels", async () => {
  const p = await h.request("PATCH", "/api/breakers/ev-ctrl-ch2", { token: owner.token, body: { ml_inference: "experimental", measurement_scope: "transformer_assembly_ac_input" } });
  assert.equal(p.status, 200);
  assert.equal(p.body.capabilities.ml_inference, "experimental");
  assert.equal(p.body.capabilities.ml_available, false);
  assert.equal(p.body.capabilities.measurement_scope, "transformer_assembly_ac_input");
  const g = await h.request("GET", "/api/ml/breakers/ev-ctrl-ch2/current-guess", { token: owner.token });
  assert.equal(g.body.status, "NOT_CONFIGURED");
  assert.equal((await h.request("PATCH", "/api/breakers/ev-ctrl-ch2", { token: owner.token, body: { measurement_scope: "lionel_output_watts" } })).status, 400);
});
