module.exports = {
  version: 13,
  name: "controller_battery",
  async up(db) {
    await db.query(`CREATE TABLE IF NOT EXISTS controller_battery (
      controller_id TEXT PRIMARY KEY REFERENCES devices(device_id) ON DELETE CASCADE,
      available BOOLEAN NOT NULL,
      voltage_v DOUBLE PRECISION,
      estimated_percent INTEGER,
      method TEXT NOT NULL,
      observed_at TIMESTAMPTZ NOT NULL,
      device_recorded_at TIMESTAMPTZ,
      CHECK ((available AND voltage_v IS NOT NULL AND estimated_percent IS NOT NULL
        AND voltage_v BETWEEN 2.8 AND 4.3 AND estimated_percent BETWEEN 0 AND 100)
        OR (NOT available AND voltage_v IS NULL AND estimated_percent IS NULL))
    )`);
  },
};
