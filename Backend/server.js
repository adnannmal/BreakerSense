require("dotenv").config();

// Fail loudly at startup instead of 500-ing on the first login.
for (const name of ["DATABASE_URL", "JWT_SECRET"]) {
  if (!process.env[name]) {
    console.error(`Missing required environment variable: ${name} (set it in Railway > Variables)`);
    process.exit(1);
  }
}
if (process.env.JWT_SECRET.length < 32) {
  console.warn("WARNING: JWT_SECRET is shorter than 32 characters; use a long random value in production.");
}
if (!process.env.CORS_ORIGIN) {
  console.warn("WARNING: CORS_ORIGIN is not set; any website can call this API from a browser.");
}

const { createApp } = require("./app");
const { pool, initDb } = require("./db");
const { startRetentionJob } = require("./jobs/retention");
const { createSender, emailConfig } = require("./services/email/senders");
const { EmailWorker } = require("./services/email/worker");

const PORT = process.env.PORT || 4000;

let server = null;
let emailWorker = null;

initDb()
  .then(() => {
    startRetentionJob(pool);

    // Email outbox worker: only when a provider is configured. EMAIL_WORKER_DISABLED=true keeps
    // queued mail in the database without sending (e.g. a second web instance).
    const cfg = emailConfig();
    if (cfg.configured && process.env.EMAIL_WORKER_DISABLED !== "true") {
      emailWorker = new EmailWorker({ pool, sender: createSender(), from: cfg.from });
      emailWorker.start();
      console.log(`Email worker started (provider: ${cfg.provider})`);
    } else {
      console.log(`Email notifications unavailable (${cfg.reason || "worker disabled"}); outbox rows are kept, nothing is sent.`);
    }

    server = createApp().listen(PORT, () => console.log(`Server running on port ${PORT}`));
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err.message);
    process.exit(1);
  });

// Orderly shutdown (Railway sends SIGTERM on deploy): stop accepting requests, let the in-flight
// email batch finish (each send is time-limited; unsent rows stay PENDING for the next start),
// then close the database pool.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  const force = setTimeout(() => process.exit(1), 15_000);
  force.unref();
  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (emailWorker) await emailWorker.stop();
    await pool.end();
  } catch (err) {
    console.error("Shutdown error:", err.message);
  }
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
