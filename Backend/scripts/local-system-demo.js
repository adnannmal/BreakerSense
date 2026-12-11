#!/usr/bin/env node
// Disposable local simulation only. No .env loading, external DB, hardware or real email.
const http = require("node:http");
const { startHarness } = require("../test-support/harness");
const { FakeSender } = require("../services/email/senders");
const { EmailWorker } = require("../services/email/worker");
const { registerVerifiedProfile } = require("../services/controlStatus");

async function startDemo({ port = 4001, controlPort = 4002 } = {}) {
  const h = await startHarness({ apiPort: port, env: { EMAIL_PROVIDER: "fake", EMAIL_WORKER_DISABLED: "false",
    EMAIL_FROM: "Local demo <demo@example.invalid>", RATE_LIMIT_EMAIL_MAX: "1000",
    CORS_ORIGIN: "http://127.0.0.1:5174", STALE_AFTER_SECONDS: "15", PG_POOL_MAX: "1" } });
  const sender = new FakeSender();
  const worker = new EmailWorker({ pool: h.pool, sender, from: "demo@example.invalid" });
  const owner = await h.registerUser("demo@example.invalid");
  const controller = "local-demo";
  const key = await h.addDevice(owner.token, controller);
  await h.addBreaker(owner.token, controller, "local-demo-ch2", 2, { name: "Breaker 2 — Lionel input" });
  const panel = await h.request("POST", "/api/panels", { token: owner.token, body: { name: "Local rehearsal — simulated", location: "No hardware connected" } });
  if (panel.status !== 201) throw new Error("Could not create local panel");
  for (const [id, scope, ml] of [[controller, "appliance_outlet", "enabled"], ["local-demo-ch2", "transformer_assembly_ac_input", "disabled"]]) {
    const result = await h.request("PATCH", `/api/breakers/${id}`, { token: owner.token,
      body: { panel_id: panel.body.panel_id, measurement_scope: scope, ml_inference: ml } });
    if (result.status !== 200) throw new Error("Could not configure local breaker");
  }
  // This registry entry exists ONLY inside this disposable simulation process.
  registerVerifiedProfile("local-rehearsal-only", { profile: "local-simulation", remote_on_off: true,
    fault_telemetry: true, fault_events: true, local_arming_required: true, local_fault_reset: true });
  let sequence = 1, eventCount = 1, online = true, busy = false, stopped = false;
  const output = [false, false], latched = [false, false], deadlines = [0, 0];
  async function postEvent(channel, reset = false) {
    output[channel - 1] = false; latched[channel - 1] = !reset;
    const event = { event_id: `local-${eventCount++}`, channel_index: channel,
      event_type: reset ? "FAULT_RESET" : "FAULT_TRIPPED", occurred_at: new Date().toISOString(),
      boot_id: "local-simulated-boot", uptime_ms: sequence * 3000, reported_output_state: "OFF", latched: !reset,
      reason: "SYNTHETIC LOCAL REHEARSAL — no hardware", ...(!reset && { fault_code: "OVER_POWER", measured: { power_w: 40 }, limit: { power_w: 20 } }) };
    const result = await h.request("POST", "/api/device/v1/events", { apiKey: key, body: { controller_id: controller, events: [event] } });
    if (result.status !== 200 || result.body.results[0].result !== "ACCEPTED") throw new Error("Local event rejected");
  }
  async function tick() {
    if (busy || stopped) return;
    busy = true;
    try {
      if (online) {
        for (let i = 0; i < 2; i++) if (output[i] && Date.now() >= deadlines[i]) output[i] = false;
        await h.telemetry(key, { controller_id: controller, firmware_version: "local-rehearsal-only", sequence: sequence++,
          recorded_at: new Date().toISOString(), channels: output.map((on, i) => ({
            channel_index: i + 1, voltage_v: 120, current_a: on ? .2 : 0, power_w: on ? 24 : 0,
            energy_kwh: .01, frequency_hz: 60, power_factor: 1, sensor_ok: true,
            reported_output_state: on ? "ON" : "OFF", fault_state: latched[i] ? "TRIPPED" : "CLEAR", fault_latched: latched[i],
            ...(latched[i] && { fault_code: "OVER_POWER" }),
          })) });
        const poll = await h.request("POST", "/api/device/v1/commands/poll", { apiKey: key, body: { controller_id: controller } });
        for (const command of poll.body.commands || []) {
          const i = command.channel_index - 1;
          const refused = command.action === "ON" && latched[i];
          if (!refused) { output[i] = command.action === "ON"; deadlines[i] = Date.now() + 30000; }
          await h.request("POST", `/api/device/v1/commands/${command.command_id}/ack`, { apiKey: key,
            body: { controller_id: controller, result: refused ? "FAILED" : "APPLIED", reported_output_state: output[i] ? "ON" : "OFF" } });
        }
      }
      await worker.runOnce();
    } finally { busy = false; }
  }
  await tick();
  const timer = setInterval(() => tick().catch(e => console.error("Local simulation:", e.message)), 3000);
  let controlBusy = false;
  const control = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${control.address().port}`) { res.writeHead(403); res.end(); return; }
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET" && req.url === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html><head><title>Local simulation controls</title><meta name="viewport" content="width=device-width"><style>body{font:18px system-ui;max-width:750px;margin:40px auto;padding:20px}button{padding:12px;margin:8px}pre{white-space:pre-wrap}</style></head><body><h1>Local simulation controls</h1><p>Synthetic data only. These buttons cannot operate hardware or send real email.</p><button onclick="run('trip',1)">Trip breaker 1</button><button onclick="run('trip',2)">Trip breaker 2</button><button onclick="run('reset',1)">Simulate local reset 1</button><button onclick="run('reset',2)">Simulate local reset 2</button><button onclick="run('offline')">Simulate connection loss</button><button onclick="run('online')">Restore connection</button><button onclick="run('email-outage')">Fail next fake email</button><button onclick="run('email-retry')">Retry queued fake email</button><button onclick="refresh()">Refresh simulation status</button><pre id="state"></pre><script>async function refresh(){document.getElementById('state').textContent=JSON.stringify(await(await fetch('/state')).json(),null,2)}async function run(action,channel=2){await fetch('/scenario',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,channel})});await refresh()}refresh();setInterval(refresh,3000)</script></body></html>`); return;
    }
    if (req.method === "GET" && req.url === "/state") {
      const verification = sender.sent.filter(m => m.text.includes("Confirmation code:")).at(-1);
      res.end(JSON.stringify({ simulation: true, online, output, latched,
        verification_code: verification?.text.match(/Confirmation code: ([A-Z0-9]{8})/)?.[1], fake_messages: sender.sent.length })); return;
    }
    if (req.method !== "POST" || req.url !== "/scenario") { res.writeHead(404); res.end("{}"); return; }
    if (controlBusy) { res.writeHead(409); res.end('{}'); return; }
    controlBusy = true;
    try {
      let body = "";
      for await (const chunk of req) { body += chunk; if (body.length > 1024) throw new Error("Body too large"); }
      const { action, channel = 2 } = JSON.parse(body);
      if (![1, 2].includes(channel)) throw new Error("Invalid channel");
      if (action === "trip") await postEvent(channel);
      else if (action === "reset") await postEvent(channel, true);
      else if (action === "offline") { online = false; output.fill(false); }
      else if (action === "online") online = true;
      else if (action === "email-outage") sender.script.push("transient");
      else if (action === "email-retry") await h.q("UPDATE email_outbox SET next_attempt_at=NOW() WHERE status='PENDING'");
      else throw new Error("Unknown scenario");
      await tick();
      res.end(JSON.stringify({ simulation: true, action }));
    } catch (e) { res.writeHead(400); res.end(JSON.stringify({ error: e.message })); }
    finally { controlBusy = false; }
  });
  await new Promise(resolve => control.listen(controlPort, "127.0.0.1", resolve));
  async function close() { stopped = true; clearInterval(timer); await new Promise(r => control.close(r)); while (busy) await new Promise(r => setTimeout(r, 10)); await h.close(); }
  return { close, api: h.base, control: `http://127.0.0.1:${control.address().port}` };
}
if (require.main === module) startDemo().then(demo => {
  console.log(`LOCAL SIMULATION ONLY: API ${demo.api}, scenario controls ${demo.control}`);
  console.log("Frontend: npm run dev:rehearsal; sign in demo@example.invalid / correct-horse-battery");
  process.once("SIGINT", () => demo.close().then(() => process.exit(0)));
  process.once("SIGTERM", () => demo.close().then(() => process.exit(0)));
}).catch(e => { console.error(e.message); process.exit(1); });
module.exports = { startDemo };
