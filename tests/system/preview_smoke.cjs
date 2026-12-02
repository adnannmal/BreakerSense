const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {ROOT,backend,output} = require('./paths.cjs');
const {startHarness} = backend('test-support/harness');
async function main() {
  const h=await startHarness();
  let server;
  const originalCwd=process.cwd();
  try {
    const frontend=path.join(ROOT,'Frontend');
    process.chdir(frontend);
    process.env.VITE_API_URL='/backend';
    process.env.VITE_BACKEND_PROXY_TARGET=h.base;
    const {preview}=await import(pathToFileURL(path.join(frontend,'node_modules/vite/dist/node/index.js')).href);
    server=await preview({root:frontend,mode:'production',preview:{host:'127.0.0.1',port:0,strictPort:true,open:false}});
    assert.equal(server.config.env.VITE_API_URL,'/backend');
    assert.equal(server.config.preview.proxy['/backend'].target,h.base,'Preview must proxy only to the isolated backend');
    const base=`http://127.0.0.1:${server.httpServer.address().port}`;
    const checks=[];
    for (const [url,status] of [['/',200],['/success',200],['/account',200],['/backend/health',200],['/backend/api/devices',401],['/backend/api/ml/model-status',401]]) {
      const response=await fetch(base+url); const text=await response.text();
      assert.equal(response.status,status,url);
      if(url==='/backend/health') assert.equal(JSON.parse(text).status,'ok');
      checks.push({path:url,http:response.status});
      if(url==='/') for(const match of text.matchAll(/(?:src|href)="(\/assets\/[^" ]+)"/g)) {
        const asset=await fetch(base+match[1]);assert.equal(asset.status,200);
        const content=await asset.text();
        if(match[1].endsWith('.js')) assert.ok(content.includes('/backend'),'Production bundle must contain the local API prefix');
        checks.push({path:match[1],http:asset.status});
      }
    }
    fs.writeFileSync(output('frontend-preview-summary.json'),JSON.stringify({status:'PASS',scope:'Production static routes/assets and same-origin API proxy; no browser DOM or real-account test.',backend:'isolated local PGlite/Express',checks},null,2));
    console.log(`PASS: ${checks.length} local production-preview and proxy checks; server closed after test.`);
  } finally { if(server) await server.close(); await h.close(); process.chdir(originalCwd); }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
