// Public, source-attributed power references stay separate from user training data.
const {writeCatalog}=require('../ml/importReferences');
const catalog=require('../data/appliance-reference-tracebase.json');
module.exports = {
  version: 10,
  name: 'appliance_references',
  async up(db) {
    await db.query(`
      CREATE TABLE IF NOT EXISTS ml_appliance_reference_sources (
        source_key TEXT PRIMARY KEY,
        dataset_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        revision TEXT NOT NULL,
        license TEXT NOT NULL,
        license_url TEXT NOT NULL,
        attribution TEXT NOT NULL,
        metadata JSONB NOT NULL,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS ml_appliance_references (
        id BIGSERIAL PRIMARY KEY,
        source_key TEXT NOT NULL REFERENCES ml_appliance_reference_sources(source_key),
        source_path TEXT NOT NULL,
        blob_sha TEXT NOT NULL,
        source_category TEXT NOT NULL,
        source_meter_id TEXT NOT NULL,
        appliance_label TEXT NOT NULL,
        power_low_w NUMERIC NOT NULL CHECK (power_low_w >= 1.5),
        power_typical_w NUMERIC NOT NULL,
        power_high_w NUMERIC NOT NULL,
        sample_count INTEGER NOT NULL CHECK (sample_count > 0),
        active_samples INTEGER NOT NULL CHECK (active_samples >= 30),
        histogram JSONB NOT NULL,
        UNIQUE (source_key, source_path),
        CHECK (power_low_w <= power_typical_w AND power_typical_w <= power_high_w)
      );
      CREATE INDEX IF NOT EXISTS ml_appliance_references_power_idx
        ON ml_appliance_references (power_low_w, power_high_w);
      ALTER TABLE ml_predictions ADD COLUMN IF NOT EXISTS reference_evidence JSONB;
    `);
    // Packaged, pinned data only: no runtime downloads or model retraining.
    await writeCatalog(db,catalog);
  },
};
