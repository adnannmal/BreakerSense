// BreakerSense migration 6: live appliance guesses + high-power alerts.
// Additive and idempotent only (ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS).
// Nothing is dropped, renamed or rewritten; existing rows keep NULL in the new columns.

module.exports = {
  version: 6,
  name: "live_guesses_power_alerts",
  async up(db) {
    // ml_predictions: where the guess came from and what was measured at the time.
    for (const col of [
      "source TEXT",          // 'live' (from incoming readings) | 'on_demand' (prediction endpoint)
      "measured_at TIMESTAMPTZ",
      "power_w NUMERIC",
    ]) {
      await db.query(`ALTER TABLE public.ml_predictions ADD COLUMN IF NOT EXISTS ${col};`);
    }

    // alerts: structured details so the UI doesn't have to parse the message text.
    for (const col of [
      "observed_value NUMERIC",
      "threshold_value NUMERIC",
      "appliance_label TEXT",
      "appliance_confidence NUMERIC",
      "last_seen_at TIMESTAMPTZ",
      "resolved_at TIMESTAMPTZ",
    ]) {
      await db.query(`ALTER TABLE public.alerts ADD COLUMN IF NOT EXISTS ${col};`);
    }

    // At most ONE open power alert per breaker, even under concurrent uploads.
    // Power alerts were disabled until now, so no existing open rows can conflict
    // (old disabled code wrote metric = NULL, which this index ignores).
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS alerts_one_open_power_alert_per_breaker
      ON public.alerts (breaker_id)
      WHERE metric = 'power' AND resolved = FALSE;
    `);
  },
};
