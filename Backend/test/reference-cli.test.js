const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {openLocalDatabase}=require('../scripts/appliance-references');

test('local CLI refuses the legacy migration-8 prototype without altering its records',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'breakersense-legacy-reference-'));
  try{
    const old=await PGlite.create(directory);
    await old.exec("CREATE TABLE breakersense_schema_migrations(version INTEGER PRIMARY KEY,name TEXT); INSERT INTO breakersense_schema_migrations VALUES (8,'appliance_references')");
    await old.close();
    await assert.rejects(()=>openLocalDatabase(directory),/legacy migration-8 reference prototype/);
    const preserved=await PGlite.create(directory);
    try{
      assert.deepEqual((await preserved.query('SELECT * FROM breakersense_schema_migrations')).rows,[{version:8,name:'appliance_references'}]);
      assert.equal((await preserved.query("SELECT to_regclass('users') AS name")).rows[0].name,null);
    }finally{await preserved.close();}
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
