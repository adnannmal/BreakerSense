#!/usr/bin/env node
// Explicit, one-message provider check. Never loaded by npm test; no DB or hardware access.
const crypto = require("node:crypto");
const { createSender, emailConfig, isValidEmail } = require("../services/email/senders");

async function main() {
  const args = process.argv.slice(2);
  const to = args[0];
  if (args.length !== 1 || !isValidEmail(to)) throw new Error("Usage: node --env-file=.env.emailjs.local scripts/email-provider-check.js recipient@example.edu");
  const cfg = emailConfig();
  if (!cfg.configured || cfg.provider !== "emailjs") throw new Error(cfg.reason || "This command requires EMAIL_PROVIDER=emailjs");
  const sender = createSender();
  const reference = `emailjs-check-${crypto.randomUUID()}`;
  const timeout = AbortSignal.timeout(10000);
  await sender.send({ to, from: cfg.from, subject: "BreakerSense — email integration test",
    text: "This is an authorized BreakerSense email integration test.\n\nThe local backend is connected to EmailJS. This message is a test, not a hardware fault.\nNo breaker has been switched.\n\nConfirm this message arrived before relying on notifications during the presentation.",
    idempotencyKey: reference, signal: timeout });
  console.log(JSON.stringify({ provider: "emailjs", status: "ACCEPTED", reference,
    inbox_receipt: "Not established by API acceptance. Check the recipient inbox separately." }, null, 2));
}

if (require.main === module) main().catch(err => { console.error(err.code || err.message); process.exitCode = 1; });
module.exports = { main };
