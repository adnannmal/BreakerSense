const {createHash} = require('node:crypto');
function validateCatalog(catalog) {
  if(catalog?.schema_version!==1 || !catalog.source || !Array.isArray(catalog.signatures) || !catalog.signatures.length || catalog.signatures.length>10000) throw new Error('Invalid catalogue');
  const s=catalog.source;
  for(const key of ['source_key','dataset_name','source_url','revision','license','license_url','attribution'])
    if(typeof s[key]!=='string'||!s[key].trim()||s[key].length>2000) throw new Error(`Invalid source ${key}`);
  if(!/^https:\/\//.test(s.source_url)||!/^https:\/\//.test(s.license_url)) throw new Error('Source and licence URLs must use HTTPS');
  const seen=new Set();
  for(const r of catalog.signatures){
    for(const key of ['source_path','blob_sha','source_category','source_meter_id','appliance_label']) if(typeof r[key]!=='string'||!r[key]||r[key].length>512) throw new Error(`Invalid reference ${key}`);
    if(seen.has(r.source_path)) throw new Error('Duplicate source path');seen.add(r.source_path);
    if(!/^[a-f0-9]{40}$/.test(r.blob_sha)) throw new Error('Invalid blob SHA');
    for(const key of ['power_low_w','power_typical_w','power_high_w']) if(typeof r[key]!=='number'||!Number.isFinite(r[key])||r[key]<1.5||r[key]>10000) throw new Error('Invalid power range');
    if(r.power_low_w>r.power_typical_w||r.power_typical_w>r.power_high_w) throw new Error('Unordered power range');
    if(!Number.isInteger(r.sample_count)||!Number.isInteger(r.active_samples)||r.active_samples<30||r.active_samples>r.sample_count) throw new Error('Invalid sample count');
    if(!Array.isArray(r.histogram)||!r.histogram.length||r.histogram.length>1000) throw new Error('Invalid histogram');
    let total=0;
    for(const b of r.histogram){if(!Number.isFinite(b.low_w)||!Number.isFinite(b.high_w)||b.low_w<0||b.high_w<=b.low_w||!Number.isInteger(b.samples)||b.samples<1) throw new Error('Invalid histogram bin');total+=b.samples;}
    if(total!==r.active_samples) throw new Error('Histogram count mismatch');
  }
  return createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
}
// Caller-owned transaction, used by the additive startup migration.
async function writeCatalog(client,catalog){
  const checksum=validateCatalog(catalog),s=catalog.source;
    const existing=await client.query('SELECT metadata FROM ml_appliance_reference_sources WHERE source_key=$1',[s.source_key]);
    if(existing.rows[0]?.metadata?.catalog_sha256 && existing.rows[0].metadata.catalog_sha256!==checksum) throw new Error('Catalogue changed under the same source key; use a new versioned source key');
    await client.query(`INSERT INTO ml_appliance_reference_sources
      (source_key,dataset_name,source_url,revision,license,license_url,attribution,metadata)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
      ON CONFLICT (source_key) DO UPDATE SET metadata=EXCLUDED.metadata,imported_at=NOW()`,
    [s.source_key,s.dataset_name,s.source_url,s.revision,s.license,s.license_url,s.attribution,JSON.stringify({...s,catalog_sha256:checksum})]);
    for(const r of catalog.signatures) await client.query(`INSERT INTO ml_appliance_references
      (source_key,source_path,blob_sha,source_category,source_meter_id,appliance_label,power_low_w,power_typical_w,power_high_w,sample_count,active_samples,histogram)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
      ON CONFLICT (source_key,source_path) DO UPDATE SET
        power_low_w=EXCLUDED.power_low_w,power_typical_w=EXCLUDED.power_typical_w,power_high_w=EXCLUDED.power_high_w,
        sample_count=EXCLUDED.sample_count,active_samples=EXCLUDED.active_samples,histogram=EXCLUDED.histogram`,
    [s.source_key,r.source_path,r.blob_sha,r.source_category,r.source_meter_id,r.appliance_label,r.power_low_w,r.power_typical_w,r.power_high_w,r.sample_count,r.active_samples,JSON.stringify(r.histogram)]);
  return {source_key:s.source_key,reference_rows:catalog.signatures.length,catalog_sha256:checksum};
}
async function importReferences(db,catalog){
  validateCatalog(catalog);
  const client=typeof db.connect==='function' && typeof db.release!=='function'?await db.connect():db;
  try{
    await client.query('BEGIN');
    const result=await writeCatalog(client,catalog);
    await client.query('COMMIT');return result;
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
  finally{if(client!==db)client.release();}
}
module.exports={validateCatalog,writeCatalog,importReferences};
