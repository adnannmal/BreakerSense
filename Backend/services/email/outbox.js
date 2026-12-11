// Persistent email outbox.
//
// Enqueue functions take the SAME client/transaction that creates the incident or event, so the
// incident and its email row commit (or roll back) together. Nothing here talks to the network;
// services/email/worker.js sends committed rows later.
//
// One row per logical delivery: delivery_key = user + incident/event + occurrence + transition.
// Re-processing the same incident cannot queue a second email (ON CONFLICT DO NOTHING).
//
// Queued-mail policy (applied again by the worker right before sending):
//   user disables email          -> pending alert/fault mail CANCELLED (EMAIL_DISABLED)
//   recipient changed/removed    -> pending mail for the old address CANCELLED (RECIPIENT_CHANGED)
//   warning resolved             -> "cleared" mail is held for the alert cooldown and CANCELLED
//                                   (INCIDENT_REOPENED) if the warning reopens meanwhile
//   incident resolved before an  -> the opening mail is still sent (it really happened) with a
//   opening mail was sent           note saying it has since resolved
//   older than EMAIL_MAX_AGE_HOURS unsent -> CANCELLED (EXPIRED_UNSENT), never sent late

const { warningEmail, faultEmail } = require("./templates");

const ALERT_KINDS = ["WARNING_OPENED", "WARNING_RESOLVED", "FAULT_TRIPPED", "FAULT_RESET"];

async function loadPrefs(db, userId) {
  const r = await db.query(
    `SELECT email_enabled, email_address, email_verified_at, email_recovery_enabled,
            email_verification_hash, email_verification_expires_at, email_verification_attempts
     FROM notification_preferences WHERE user_id = $1`,
    [userId]
  );
  return r.rows[0] || null;
}

function canEmail(prefs) {
  return Boolean(prefs && prefs.email_enabled && prefs.email_address && prefs.email_verified_at);
}

async function breakerContext(db, breaker) {
  const r = await db.query(
    `SELECT b.breaker_id, b.name, b.controller_id, b.channel_number, b.contactor_state, b.user_id, p.name AS panel_name
     FROM breakers b LEFT JOIN panels p ON p.panel_id = b.panel_id WHERE b.breaker_id = $1`,
    [breaker.breaker_id]
  );
  const row = r.rows[0] || breaker;
  return {
    breaker_id: row.breaker_id,
    breaker_name: row.name,
    controller_id: row.controller_id,
    channel_number: row.channel_number,
    panel_name: row.panel_name || null,
    reported_output_state: row.contactor_state || null,
    user_id: row.user_id,
  };
}

async function insertOutbox(db, row) {
  const r = await db.query(
    `INSERT INTO email_outbox (user_id, recipient, kind, delivery_key, subject, body_text, alert_id, device_event_id, next_attempt_at, verification_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + make_interval(secs => $9::int), $10)
     ON CONFLICT (delivery_key) DO NOTHING
     RETURNING id`,
    [row.userId, row.recipient, row.kind, row.deliveryKey, row.subject, row.text, row.alertId ?? null,
      row.deviceEventId ?? null, Math.max(0, Math.round(row.delaySeconds || 0)), row.verificationHash ?? null]
  );
  return r.rows[0] ? r.rows[0].id : null;
}

// transition: OPENED | RESOLVED
async function enqueueAlertEmail(db, { alert, breaker, transition, delaySeconds = 0 }) {
  const prefs = await loadPrefs(db, breaker.user_id);
  if (!canEmail(prefs)) return null;
  if (transition === "RESOLVED" && prefs.email_recovery_enabled === false) return null;
  const ctx = await breakerContext(db, breaker);
  const { subject, text } = warningEmail(ctx, alert, transition);
  return insertOutbox(db, {
    userId: breaker.user_id,
    recipient: prefs.email_address,
    kind: transition === "RESOLVED" ? "WARNING_RESOLVED" : "WARNING_OPENED",
    deliveryKey: `u${breaker.user_id}:alert:${alert.id}:occ${alert.occurrence_count ?? 1}:${transition}`,
    subject,
    text,
    alertId: alert.id,
    delaySeconds: transition === "RESOLVED" ? delaySeconds : 0,
  });
}

// transition: FAULT_TRIPPED | FAULT_RESET ; ev = device_events row
async function enqueueFaultEmail(db, { ev, breaker, alertId = null, transition }) {
  const prefs = await loadPrefs(db, breaker.user_id);
  if (!canEmail(prefs)) return null;
  if (transition === "FAULT_RESET" && prefs.email_recovery_enabled === false) return null;
  if (transition === "FAULT_RESET" && alertId !== null) {
    const sent = await db.query(`SELECT id FROM email_outbox WHERE alert_id = $1 AND kind = 'FAULT_RESET' LIMIT 1`, [alertId]);
    if (sent.rows.length) return null;
  }
  const ctx = await breakerContext(db, breaker);
  const { subject, text } = faultEmail(ctx, ev, transition);
  return insertOutbox(db, {
    userId: breaker.user_id,
    recipient: prefs.email_address,
    kind: transition,
    deliveryKey: transition === "FAULT_RESET" && alertId !== null
      ? `u${breaker.user_id}:fault-incident:${alertId}:RESET`
      : `u${breaker.user_id}:event:${ev.id}:${transition}`,
    subject,
    text,
    alertId,
    deviceEventId: ev.id,
  });
}

async function enqueueAccountEmail(db, { userId, recipient, kind, deliveryKey, subject, text, verificationHash = null }) {
  return insertOutbox(db, { userId, recipient, kind, deliveryKey, subject, text, verificationHash });
}

async function cancelPending(db, userId, reason, { kinds = null, exceptRecipient = null } = {}) {
  const r = await db.query(
    `UPDATE email_outbox SET status = 'CANCELLED', cancelled_reason = $2, updated_at = NOW(),
            lease_owner = NULL, lease_expires_at = NULL
     WHERE user_id = $1 AND status = 'PENDING'
       AND ($3::text[] IS NULL OR kind = ANY($3::text[]))
       AND ($4::text IS NULL OR recipient <> $4::text)`,
    [userId, reason, kinds, exceptRecipient]
  );
  return r.rowCount;
}

// Called by the worker right before sending. Returns { send: true, note? } or { send: false, reason }.
async function checkStillEligible(db, row) {
  const prefs = await loadPrefs(db, row.user_id);
  if (!prefs || prefs.email_address !== row.recipient) return { send: false, reason: "RECIPIENT_CHANGED" };
  if (row.kind === "VERIFY") {
    if (prefs.email_verified_at) return { send: false, reason: "ALREADY_VERIFIED" };
    if (!row.verification_hash || row.verification_hash !== prefs.email_verification_hash)
      return { send: false, reason: "VERIFICATION_SUPERSEDED" };
    const expiry = new Date(prefs.email_verification_expires_at).getTime();
    if (!prefs.email_verification_expires_at || !Number.isFinite(expiry) || expiry <= Date.now())
      return { send: false, reason: "VERIFICATION_EXPIRED" };
    if (prefs.email_verification_attempts >= 5) return { send: false, reason: "VERIFICATION_LOCKED" };
    return { send: true };
  }
  if (!prefs.email_verified_at) return { send: false, reason: "RECIPIENT_NOT_VERIFIED" };
  if (row.kind === "TEST") return { send: true };
  if (!prefs.email_enabled) return { send: false, reason: "EMAIL_DISABLED" };
  if (["WARNING_RESOLVED", "FAULT_RESET"].includes(row.kind) && prefs.email_recovery_enabled === false)
    return { send: false, reason: "RECOVERY_DISABLED" };
  if (ALERT_KINDS.includes(row.kind) && row.alert_id) {
    const a = await db.query(`SELECT resolved, resolved_at FROM alerts WHERE id = $1`, [row.alert_id]);
    const alert = a.rows[0];
    if (row.kind === "WARNING_RESOLVED" && alert && !alert.resolved) return { send: false, reason: "INCIDENT_REOPENED" };
    if ((row.kind === "WARNING_OPENED" || row.kind === "FAULT_TRIPPED") && alert && alert.resolved && alert.resolved_at) {
      return { send: true, note: `Status when this email was sent: resolved at ${new Date(alert.resolved_at).toISOString()}.` };
    }
  }
  return { send: true };
}

function maskEmail(address) {
  if (!address) return null;
  const [local, domain] = address.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
}

function serializeDelivery(r) {
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  return {
    id: String(r.id),
    kind: r.kind,
    // PENDING/SENDING = queued; SENT = the provider ACCEPTED it (inbox receipt is not observable);
    // FAILED = gave up; CANCELLED = deliberately not sent (see cancelled_reason)
    status: r.status,
    recipient: maskEmail(r.recipient),
    subject: r.subject,
    alert_id: r.alert_id,
    device_event_id: r.device_event_id === null ? null : String(r.device_event_id),
    attempts: r.attempts,
    next_attempt_at: r.status === "PENDING" ? iso(r.next_attempt_at) : null,
    last_error: r.last_error,
    provider: r.provider,
    provider_accepted: r.status === "SENT",
    provider_message_id: r.provider_message_id,
    cancelled_reason: r.cancelled_reason,
    created_at: iso(r.created_at),
    sent_at: iso(r.sent_at),
  };
}

module.exports = {
  ALERT_KINDS,
  loadPrefs,
  canEmail,
  enqueueAlertEmail,
  enqueueFaultEmail,
  enqueueAccountEmail,
  cancelPending,
  checkStillEligible,
  maskEmail,
  serializeDelivery,
};
