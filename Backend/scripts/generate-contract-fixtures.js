#!/usr/bin/env node
// Regenerates docs/fixtures/*.json from REAL responses of the current code, using the in-process
// test harness (PGlite, in-memory fake email sender). Touches no real database, provider or inbox.
//   node scripts/generate-contract-fixtures.js
// All values are fictitious demo values, not approved hardware trip settings.

const fs = require("node:fs");
const path = require("node:path");
const { startHarness } = require("../test-support/harness");
const { FakeSender } = require("../services/email/senders");
const { EmailWorker } = require("../services/email/worker");

const OUT = path.join(__dirname, "..", "docs", "fixtures");

async function main() {
  const h = await startHarness({ env: { EMAIL_PROVIDER: "fake", EMAIL_FROM: "BreakerSense <alerts@example.invalid>" } });
  const files = {};
  const save = (name, value) => (files[name] = value);
  try {
    const sender = new FakeSender();
    const worker = new EmailWorker({ pool: h.pool, sender, log: { error() {} } });
    const user = await h.registerUser("demo-owner@example.test");
    const key = await h.addDevice(user.token, "esp32-1");
    await h.addBreaker(user.token, "esp32-1", "esp32-1-ch2", 2, { name: "Bench outlet", thresholds: { current_threshold: 5 } });

    const ch = (i, w, extra = {}) => ({ channel_index: i, voltage_v: 120.2, current_a: Math.round((w / 120.2) * 1000) / 1000, power_w: w, energy_kwh: 0.42, frequency_hz: 60, power_factor: 0.95, sensor_ok: true, reported_output_state: "OFF", ...extra });
    const legacyTelemetry = { controller_id: "esp32-1", firmware_version: "pzem-v1-dual-demo-8", sequence: 5001, recorded_at: new Date().toISOString(), channels: [ch(1, 0), ch(2, 0)] };
    save("telemetry-legacy-request.json", legacyTelemetry);
    save("telemetry-legacy-response.json", (await h.telemetry(key, legacyTelemetry)).body);
    save("telemetry-duplicate-response.json", (await h.telemetry(key, legacyTelemetry)).body);
    const withFault = { controller_id: "esp32-1", firmware_version: "pzem-v1-dual-demo-8", sequence: 5002, recorded_at: new Date().toISOString(), channels: [ch(1, 0), ch(2, 0, { fault_state: "CLEAR", fault_latched: false, protection_config_version: 1 })] };
    save("telemetry-with-fault-status-request.json", withFault);
    save("telemetry-with-fault-status-response.json", (await h.telemetry(key, withFault)).body);
    save("breaker-legacy-demo-response.json", (await h.request("GET", "/api/breakers/esp32-1", { token: user.token })).body);

    // Email recipient set-up
    save("email-recipient-put-response.json", (await h.request("PUT", "/alerts/preferences/email", { token: user.token, body: { address: "demo-owner@example.test" } })).body);
    await worker.runOnce();
    const code = sender.sent[0].text.match(/Confirmation code: ([A-Z0-9]{8})/)[1];
    save("email-verify-wrong-code-response.json", (await h.request("POST", "/alerts/preferences/email/verify", { token: user.token, body: { code: "AAAAAAAA" } })).body);
    await h.request("POST", "/alerts/preferences/email/verify", { token: user.token, body: { code } });
    save("preferences-email-enabled-response.json", (await h.request("PUT", "/alerts/preferences", { token: user.token, body: { email_enabled: true } })).body);

    const now = Date.now();
    const eventsRequest = {
      controller_id: "esp32-1",
      events: [
        { event_id: "esp32-1-b7f3-000042", channel_index: 2, event_type: "FAULT_TRIPPED", fault_code: "OVER_CURRENT", occurred_at: new Date(now).toISOString(), boot_id: "b7f3", uptime_ms: 123456, measured: { current_a: 0.45 }, limit: { current_a: 0.3 }, reported_output_state: "OFF", latched: true, protection_config_version: 1 },
        { event_id: "esp32-1-b7f3-000043", channel_index: 1, event_type: "DEMO_TIMEOUT_OFF", occurred_at: null, boot_id: "b7f3", uptime_ms: 125000, reported_output_state: "OFF" },
        { event_id: "esp32-1-b7f3-000044", channel_index: 1, event_type: "FAULT_TRIPPED", fault_code: "MELTED", occurred_at: null, boot_id: "b7f3", uptime_ms: 125100 },
      ],
    };
    save("events-request.json", eventsRequest);
    save("events-response.json", (await h.request("POST", "/api/device/v1/events", { apiKey: key, body: eventsRequest })).body);
    const conflict = JSON.parse(JSON.stringify(eventsRequest));
    conflict.events = [{ ...conflict.events[0], measured: { current_a: 0.5 } }, conflict.events[1]];
    save("events-duplicate-and-conflict-response.json", (await h.request("POST", "/api/device/v1/events", { apiKey: key, body: conflict })).body);
    save("events-invalid-batch-response.json", (await h.request("POST", "/api/device/v1/events", { apiKey: key, body: { controller_id: "esp32-1", events: [] } })).body);

    save("breaker-tripped-response.json", (await h.request("GET", "/api/breakers/esp32-1-ch2", { token: user.token })).body);
    save("breaker-events-response.json", (await h.request("GET", "/api/breakers/esp32-1-ch2/events", { token: user.token })).body);
    save("alerts-fault-response.json", (await h.request("GET", "/alerts?breaker_id=esp32-1-ch2", { token: user.token })).body);
    await h.telemetry(key, { controller_id: "esp32-1", sequence: 5003, channels: [ch(2, 0)] });
    save("command-on-refused-tripped-response.json", (await h.request("POST", "/api/breakers/esp32-1-ch2/commands", { token: user.token, body: { action: "ON" } })).body);
    save("protection-config-get-legacy-response.json", (await h.request("GET", "/api/breakers/esp32-1-ch2/protection-config", { token: user.token })).body);
    save("protection-config-put-unsupported-response.json", (await h.request("PUT", "/api/breakers/esp32-1-ch2/protection-config", { token: user.token, body: { settings: { current_a_max: 0.3 } } })).body);

    await worker.runOnce();
    save("email-deliveries-response.json", (await h.request("GET", "/alerts/email-deliveries", { token: user.token })).body);
    const trip = sender.sent.find((m) => m.subject.includes("TRIPPED"));
    save("email-trip-example.json", { subject: trip.subject, text: trip.text });

    fs.mkdirSync(OUT, { recursive: true });
    for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(OUT, name), JSON.stringify(value, null, 2) + "\n");
    console.log(`Wrote ${Object.keys(files).length} fixtures to ${OUT}`);
  } finally {
    await h.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
