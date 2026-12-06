// BreakerSense migration 11: durable telemetry receipts, controller fault events, control status,
// versioned protection configuration, email recipients and a persistent email outbox.
//
// Additive only: new tables and nullable/defaulted columns. No existing row is rewritten except
// that every new column starts NULL/default. Migrations 008 (alerts), 009 (panels) and
// 010 (references) are untouched.

module.exports = {
  version: 11,
  name: "fault_events_email_outbox",
  async up(db) {
    // 1. Durable telemetry idempotency. A sample is identified by controller + sequence + the
    //    device timestamp it carried ('' when the clock was unknown). Pruned by the retention job.
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.telemetry_receipts (
        controller_id TEXT NOT NULL REFERENCES public.devices(device_id) ON DELETE CASCADE,
        sequence BIGINT NOT NULL,
        recorded_key TEXT NOT NULL DEFAULT '',
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (controller_id, sequence, recorded_key)
      );
    `);
    await db.query(`CREATE INDEX IF NOT EXISTS telemetry_receipts_received_idx ON public.telemetry_receipts (received_at);`);

    // 2. Breaker live-state ordering + firmware-reported fault status + applied protection version.
    //    NULL fault_state = unknown / not supported by the firmware (never "healthy").
    for (const col of [
      "last_report_recorded_at TIMESTAMPTZ",
      "fault_state TEXT",
      "fault_code TEXT",
      "fault_latched BOOLEAN",
      "fault_reset_required BOOLEAN",
      "fault_event_id TEXT",
      "fault_observed_at TIMESTAMPTZ",
      "fault_status_source TEXT",
      "fault_status_boot_id TEXT",
      "fault_status_uptime_ms BIGINT",
      "fault_status_received_at TIMESTAMPTZ",
      "protection_applied_version INTEGER",
      "protection_applied_at TIMESTAMPTZ",
      // NULL = enabled (current behaviour). 'disabled' | 'experimental' keep classifier labels
      // out of live guesses, alerts and emails (e.g. the Lionel transformer assembly channel).
      "ml_inference TEXT",
      // What the PZEM on this channel actually measures, e.g. 'appliance_outlet' or
      // 'transformer_assembly_ac_input'. NULL = not described.
      "measurement_scope TEXT",
    ]) {
      await db.query(`ALTER TABLE public.breakers ADD COLUMN IF NOT EXISTS ${col};`);
    }

    // 3. Controller-generated durable events (fault trips, resets, output changes, demo timeouts,
    //    protection-config acknowledgments). Unique per authenticated controller + event_id.
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.device_events (
        id BIGSERIAL PRIMARY KEY,
        controller_id TEXT NOT NULL REFERENCES public.devices(device_id) ON DELETE CASCADE,
        event_id TEXT NOT NULL,
        breaker_id TEXT REFERENCES public.breakers(breaker_id) ON DELETE SET NULL,
        channel_index INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        fault_code TEXT,
        output_cause TEXT,
        command_id TEXT,
        occurred_at TIMESTAMPTZ,
        boot_id TEXT,
        uptime_ms BIGINT,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        delivery_delay_seconds NUMERIC,
        delayed BOOLEAN,
        measured JSONB,
        limit_values JSONB,
        reported_output_state TEXT,
        latched BOOLEAN,
        protection_config_version INTEGER,
        reason TEXT,
        payload_hash TEXT NOT NULL,
        status_effect TEXT NOT NULL,
        UNIQUE (controller_id, event_id)
      );
    `);
    await db.query(`CREATE INDEX IF NOT EXISTS device_events_breaker_idx ON public.device_events (breaker_id, received_at DESC);`);

    // 4. Versioned protection configuration: requested (desired) vs firmware-applied.
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.protection_configs (
        id BIGSERIAL PRIMARY KEY,
        breaker_id TEXT NOT NULL REFERENCES public.breakers(breaker_id) ON DELETE CASCADE,
        version INTEGER NOT NULL CHECK (version > 0),
        settings JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        requested_by INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
        requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        delivered_at TIMESTAMPTZ,
        delivery_count INTEGER NOT NULL DEFAULT 0,
        acknowledged_at TIMESTAMPTZ,
        ack_event_id TEXT,
        failure_reason TEXT,
        UNIQUE (breaker_id, version)
      );
    `);

    // 5. Alerts: structured fault/warning details. NULL alert_kind on old rows means WARNING.
    for (const col of [
      "alert_kind TEXT",
      "fault_code TEXT",
      "device_event_id BIGINT",
      "protection_config_version INTEGER",
      "occurred_at TIMESTAMPTZ",
      "unit TEXT",
      "resolved_reason TEXT",
    ]) {
      await db.query(`ALTER TABLE public.alerts ADD COLUMN IF NOT EXISTS ${col};`);
    }
    // At most one open firmware-fault incident per breaker. metric = 'fault' is new, so no
    // existing row can conflict.
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS alerts_one_open_fault_per_breaker
      ON public.alerts (breaker_id) WHERE metric = 'fault' AND resolved = FALSE;
    `);

    // 6. Email recipient + preference (in_app_enabled is preserved as is).
    for (const col of [
      "email_enabled BOOLEAN NOT NULL DEFAULT FALSE",
      "email_address TEXT",
      "email_verified_at TIMESTAMPTZ",
      "email_verification_hash TEXT",
      "email_verification_expires_at TIMESTAMPTZ",
      "email_verification_sent_at TIMESTAMPTZ",
      "email_verification_attempts INTEGER NOT NULL DEFAULT 0",
      "email_recovery_enabled BOOLEAN NOT NULL DEFAULT TRUE",
    ]) {
      await db.query(`ALTER TABLE public.notification_preferences ADD COLUMN IF NOT EXISTS ${col};`);
    }

    // 7. Persistent email outbox. Rows are created in the same transaction as the incident and
    //    sent later by the worker. delivery_key makes enqueueing idempotent.
    await db.query(`
      CREATE TABLE IF NOT EXISTS public.email_outbox (
        id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
        recipient TEXT NOT NULL,
        kind TEXT NOT NULL,
        delivery_key TEXT NOT NULL UNIQUE,
        subject TEXT NOT NULL,
        body_text TEXT NOT NULL,
        alert_id INTEGER REFERENCES public.alerts(id) ON DELETE SET NULL,
        device_event_id BIGINT REFERENCES public.device_events(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 8,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        lease_owner TEXT,
        lease_expires_at TIMESTAMPTZ,
        last_error TEXT,
        provider TEXT,
        provider_message_id TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        sent_at TIMESTAMPTZ,
        cancelled_reason TEXT
      );
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS email_outbox_due_idx
      ON public.email_outbox (next_attempt_at) WHERE status IN ('PENDING', 'SENDING');
    `);
    await db.query(`CREATE INDEX IF NOT EXISTS email_outbox_user_idx ON public.email_outbox (user_id, created_at DESC);`);
  },
};
