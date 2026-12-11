#!/usr/bin/env node
// Configuration check only; no API request, database connection or message send.
require("dotenv").config();
const { emailConfig } = require("../services/email/senders");
const cfg = emailConfig();
console.log(JSON.stringify({
  provider: cfg.provider,
  configured: cfg.configured,
  mode: cfg.configured ? (cfg.provider === "fake" ? "simulation" : "live") : "disabled",
  worker_enabled: cfg.configured && process.env.EMAIL_WORKER_DISABLED !== "true",
  unavailable_reason: cfg.reason,
  required_for_resend: ["EMAIL_PROVIDER=resend", "EMAIL_FROM (verified sender)", "RESEND_API_KEY"],
  required_for_emailjs: ["EMAIL_PROVIDER=emailjs", "EMAILJS_SERVICE_ID", "EMAILJS_TEMPLATE_ID", "EMAILJS_PUBLIC_KEY", "EMAILJS_PRIVATE_KEY"],
  emailjs_private_key_present: cfg.provider === "emailjs" && Boolean(process.env.EMAILJS_PRIVATE_KEY?.trim()),
  remaining_live_checks: "Connected service/template, account permission for server API requests, recipient verification, quota, and actual inbox receipt are not checked by this command.",
}, null, 2));
process.exitCode = cfg.configured ? 0 : 1;
