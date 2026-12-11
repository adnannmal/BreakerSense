// Additive reliability metadata. Receipt times are not device occurrence clocks.
module.exports = {
  version: 12,
  name: "fault_ordering_email_generation",
  async up(db) {
    await db.query(`ALTER TABLE public.breakers ADD COLUMN IF NOT EXISTS fault_status_clock_known BOOLEAN NOT NULL DEFAULT FALSE`);
    await db.query(`UPDATE public.breakers b SET fault_status_clock_known = TRUE
      WHERE (b.fault_status_source = 'event' AND EXISTS (
        SELECT 1 FROM public.device_events e WHERE e.controller_id = b.controller_id
          AND e.event_id = b.fault_event_id AND e.occurred_at IS NOT NULL))
         OR (b.fault_status_source = 'telemetry' AND b.last_report_recorded_at IS NOT NULL
          AND b.fault_observed_at = b.last_report_recorded_at)`);
    await db.query(`ALTER TABLE public.email_outbox ADD COLUMN IF NOT EXISTS verification_hash TEXT`);
    // Old unsent verification rows cannot prove which code generation they belong to.
    await db.query(`UPDATE public.email_outbox SET status = 'CANCELLED',
      cancelled_reason = 'VERIFICATION_GENERATION_UNKNOWN', body_text = '[redacted]',
      lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
      WHERE kind = 'VERIFY' AND verification_hash IS NULL AND status IN ('PENDING', 'SENDING')`);
  },
};
