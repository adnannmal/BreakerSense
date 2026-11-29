// Circuit labels are metadata; physical breaker channel numbers remain unchanged.
module.exports = {
  version: 7,
  name: "device_channel_label",
  async up(db) {
    await db.query("ALTER TABLE public.devices ADD COLUMN IF NOT EXISTS channel TEXT;");
  },
};
