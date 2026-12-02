#!/usr/bin/env node
// A local-only PostgreSQL/PGlite catalogue. DATABASE_URL is never read here.
const fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {runMigrations}=require('../migrations');
const {importReferences}=require('../ml/importReferences');
const {lookupReferences}=require('../ml/references');

async function openLocalDatabase(directory){
  if(typeof directory!=='string'||directory.includes('://'))throw new Error('Use a local directory, not a database URL');
  fs.mkdirSync(path.resolve(directory),{recursive:true});
  const engine=await PGlite.create(path.resolve(directory));
  const adapter={query:async(sql,params)=>params?.length?engine.query(sql,params):(await engine.exec(sql)).at(-1)||{rows:[]}};
  adapter.connect=async()=>({...adapter,release(){}});
  try {
    const exists=await adapter.query("SELECT to_regclass('breakersense_schema_migrations') AS name");
    if(exists.rows[0]?.name){
      const previous=await adapter.query('SELECT name FROM breakersense_schema_migrations WHERE version=8');
      if(previous.rows[0]?.name==='appliance_references')throw new Error('This directory is the legacy migration-8 reference prototype. Preserve it and use a fresh local directory (default: appliance-reference-v2).');
    }
    await runMigrations(adapter,{log:()=>{}});
  } catch(error) { await engine.close(); throw error; }
  return {db:adapter,close:()=>engine.close()};
}
async function main(){
  const [command,...rest]=process.argv.slice(2),args={};
  for(let i=0;i<rest.length;i+=2){if(!['--db','--catalog','--power'].includes(rest[i])||!rest[i+1])throw new Error('Usage: node scripts/appliance-references.js import|lookup [--db local-directory] [--catalog file.json] [--power watts]');args[rest[i]]=rest[i+1];}
  if(!['import','lookup'].includes(command))throw new Error('Command must be import or lookup');
  const root=path.resolve(__dirname,'..');
  const local=await openLocalDatabase(args['--db']||path.join(root,'.local-data','appliance-reference-v2'));
  try{
    if(command==='import'){
      const catalogue=JSON.parse(fs.readFileSync(args['--catalog']||path.join(root,'data','appliance-reference-tracebase.json'),'utf8'));
      console.log(JSON.stringify(await importReferences(local.db,catalogue),null,2));
    }else{
      if(args['--power']===undefined||!Number.isFinite(Number(args['--power']))||Number(args['--power'])<0||Number(args['--power'])>10000)throw new Error('--power must be 0-10000 W');
      console.log(JSON.stringify(await lookupReferences(local.db,Number(args['--power'])),null,2));
    }
  }finally{await local.close();}
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={openLocalDatabase};
