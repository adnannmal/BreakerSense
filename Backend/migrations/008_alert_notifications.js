module.exports = {
  version: 8,
  name: "alert_notifications",
  async up(db) {
    await db.query("ALTER TABLE public.alerts ADD COLUMN IF NOT EXISTS occurrence_count INTEGER;");
    await db.query("UPDATE public.alerts SET occurrence_count = 1 WHERE occurrence_count IS NULL;");
    await db.query("ALTER TABLE public.alerts ALTER COLUMN occurrence_count SET DEFAULT 1;");
    await db.query("ALTER TABLE public.alerts ALTER COLUMN occurrence_count SET NOT NULL;");

    await db.query("ALTER TABLE public.alerts ADD COLUMN IF NOT EXISTS last_occurrence_at TIMESTAMPTZ;");
    await db.query("UPDATE public.alerts SET last_occurrence_at = created_at WHERE last_occurrence_at IS NULL;");
    await db.query("ALTER TABLE public.alerts ALTER COLUMN last_occurrence_at SET DEFAULT NOW();");
    await db.query("ALTER TABLE public.alerts ALTER COLUMN last_occurrence_at SET NOT NULL;");

    await db.query(`
      CREATE TABLE IF NOT EXISTS public.alert_user_states (
        user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
        alert_id INTEGER NOT NULL REFERENCES public.alerts(id) ON DELETE CASCADE,
        read_occurrence_count INTEGER NOT NULL DEFAULT 0,
        acknowledged_occurrence_count INTEGER NOT NULL DEFAULT 0,
        read_at TIMESTAMPTZ,
        acknowledged_at TIMESTAMPTZ,
        PRIMARY KEY (user_id, alert_id)
      );
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS alert_user_states_user_read_idx
      ON public.alert_user_states (user_id, read_occurrence_count);
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS public.notification_preferences (
        user_id INTEGER PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
        in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  },
};
