// Persistent, owner-scoped electrical panel grouping for logical breakers.
module.exports = {
  version: 9,
  name: "panel_hierarchy",
  async up(db) {
    await db.query(`
      CREATE TABLE IF NOT EXISTS panels (
        panel_id BIGSERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
        location TEXT CHECK (location IS NULL OR length(location) <= 100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (panel_id, user_id)
      );
    `);
    await db.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS panels_user_name_lower_unique
      ON panels (user_id, lower(name));
    `);
    await db.query(`
      ALTER TABLE breakers ADD COLUMN IF NOT EXISTS panel_id BIGINT;
    `);
    await db.query(`
      ALTER TABLE breakers
      ADD CONSTRAINT breakers_panel_owner_fk
      FOREIGN KEY (panel_id, user_id)
      REFERENCES panels (panel_id, user_id)
      ON DELETE RESTRICT;
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS breakers_panel_idx
      ON breakers (panel_id, channel_number);
    `);
  },
};
