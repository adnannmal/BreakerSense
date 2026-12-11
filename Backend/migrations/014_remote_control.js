// Additive remote recovery, boot-bound commands and controller-reported readiness.
module.exports = { version: 14, name: "remote_control", async up(db) {
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS control_boot_id TEXT`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS panel_id INTEGER REFERENCES panels(panel_id) ON DELETE SET NULL`);
  await db.query(`UPDATE devices d SET panel_id = q.panel_id FROM (
    SELECT controller_id, MIN(panel_id) AS panel_id FROM breakers
    GROUP BY controller_id HAVING COUNT(DISTINCT panel_id) = 1 AND COUNT(*) = COUNT(panel_id)
  ) q WHERE d.device_id = q.controller_id AND d.panel_id IS NULL`);
  await db.query(`ALTER TABLE breakers ADD COLUMN IF NOT EXISTS control_enabled BOOLEAN`);
  await db.query(`ALTER TABLE breakers ADD COLUMN IF NOT EXISTS control_paused BOOLEAN`);
  await db.query(`ALTER TABLE breakers ADD COLUMN IF NOT EXISTS control_status_at TIMESTAMPTZ`);
  await db.query(`ALTER TABLE commands ADD COLUMN IF NOT EXISTS requested_boot_id TEXT`);
  await db.query(`ALTER TABLE commands ADD COLUMN IF NOT EXISTS requested_protection_version INTEGER`);
  await db.query(`ALTER TABLE commands ADD COLUMN IF NOT EXISTS expected_fault_event_id TEXT`);
  await db.query(`ALTER TABLE commands DROP CONSTRAINT IF EXISTS commands_bs_action_check`);
  await db.query(`ALTER TABLE commands ADD CONSTRAINT commands_bs_action_check
    CHECK (action IN ('ON','OFF','RECOVER','ENABLE','PAUSE'))`);
}};
