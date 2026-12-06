#!/usr/bin/env node
// Local rehearsal server: real backend code + an in-process Postgres (PGlite, data in memory,
// discarded on exit) + the fake email sender, which prints every message to this console and
// sends nothing. No Railway database, provider or inbox is touched.
//
//   node scripts/local-fake-mail.js          (API on http://localhost:4000, or PORT)
//
// Point the frontend's API URL at it, register a throwaway account, add a device, then e.g.
// PUT /alerts/preferences/email and read the confirmation code from this console.

const { PGlite } = require("@electric-sql/pglite");
const { PGLiteSocketServer } = require("@electric-sql/pglite-socket");

(async () => {
  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await socket.start();
  const port = socket.getServerConn().split(":").pop();
  Object.assign(process.env, {
    DATABASE_URL: `postgresql://postgres@127.0.0.1:${port}/postgres`,
    PGSSL: "false",
    JWT_SECRET: process.env.JWT_SECRET || "local-only-secret-not-for-production-0123456789",
    EMAIL_PROVIDER: "fake",
    EMAIL_FAKE_LOG: "true",
    EMAIL_WORKER_POLL_MS: process.env.EMAIL_WORKER_POLL_MS || "2000",
  });
  delete process.env.RESEND_API_KEY;
  console.log(`Local PGlite on port ${port} (in memory). Fake email: messages print here, nothing is sent.`);
  require("../server");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
