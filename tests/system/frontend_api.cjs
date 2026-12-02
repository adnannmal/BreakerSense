// Exercise the actual frontend API client against the real isolated backend.
// Only import.meta.env is supplied by this test; requests/headers/bodies are real.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || process.env.BREAKERSENSE_REPO || path.join(__dirname,'../..'));
const { startHarness } = require(path.join(root, 'Backend/test-support/harness'));

async function main() {
  const h = await startHarness({env:{JSON_BODY_LIMIT:'2kb'}});
  const originalFetch=globalThis.fetch;
  globalThis.fetch=(url, options)=>{
    if (new URL(String(url)).origin!==h.base) throw new Error('System tests refuse non-local API destinations');
    return originalFetch(url,options);
  };
  const storage = new Map();
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>storage.get(k)??null}});
  try {
    const source = fs.readFileSync(path.join(root,'Frontend/src/api.js'),'utf8');
    assert.equal(source.split('import.meta.env.VITE_API_URL').length,2);
    const executable = source.replace('import.meta.env.VITE_API_URL',JSON.stringify(h.base));
    const {api} = await import('data:text/javascript;base64,'+Buffer.from(executable).toString('base64'));
    await assert.rejects(api.getDevices(), /token|unauthorized/i);
    const email='frontend-contract@example.test', password='frontend-contract-password';
    await api.register(email,password);
    const login=await api.login(email,password);
    assert.ok(login.token);
    storage.set('token',login.token);
    assert.deepEqual(await api.getDevices(),[]);
    const device=await api.addDevice({device_id:'frontend-contract',nickname:'Bench Lamp',channel:'Lighting'});
    assert.ok(device.api_key);
    assert.equal((await api.getDevices())[0].channel,'Lighting');
    await api.updateDeviceChannel('frontend-contract','Lab Circuit');
    assert.equal((await api.getDevices())[0].channel,'Lab Circuit');
    const live=await h.telemetry(device.api_key,{controller_id:'frontend-contract',channels:[{
      channel_index:1,sensor_ok:true,reported_output_state:'ON',voltage_v:120,current_a:.5,power_w:60,power_factor:1}]});
    assert.equal(live.status,200);
    const dashboard=await api.getDashboard('frontend-contract');
    assert.equal(dashboard.device.status,'ON');
    assert.equal(Number(dashboard.latest.power),60);
    assert.ok(Array.isArray(dashboard.history));
    const queued=await api.commandDevice('frontend-contract','OFF');
    assert.ok(queued.command_id);
    const poll=await h.request('POST','/api/device/v1/commands/poll',{apiKey:device.api_key,body:{controller_id:'frontend-contract'}});
    assert.ok(poll.body.commands.some(c=>c.command_id===queued.command_id));
    const ack=await h.request('POST',`/api/device/v1/commands/${queued.command_id}/ack`,{apiKey:device.api_key,
      body:{controller_id:'frontend-contract',result:'APPLIED',reported_output_state:'OFF',physical_feedback_state:'UNKNOWN'}});
    assert.equal(ack.status,200);
    assert.equal((await api.getDashboard('frontend-contract')).device.status,'OFF');
    assert.ok(Array.isArray(await api.getReadings()));
    assert.ok(Array.isArray(await api.getAlerts()));
    await assert.rejects(api.forgotPassword(email), /not available/i);
    await assert.rejects(api.resetPassword('local-test-only',password), /not available/i);
    const rotation=await api.rotateDeviceKey('frontend-contract');
    assert.notEqual(rotation.api_key,device.api_key);
    const oldKey=await h.telemetry(device.api_key,{controller_id:'frontend-contract',channels:[]});
    assert.equal(oldKey.status,401);
    // Structured backend errors must remain readable in existing frontend flows.
    await assert.rejects(api.register(email,'x'.repeat(3000)), /too large|payload/i);
    await api.deleteDevice('frontend-contract');
    assert.deepEqual(await api.getDevices(),[]);
    const nativeFetch=globalThis.fetch;
    try {
      globalThis.fetch=async()=>new Response(JSON.stringify({error:{code:'SENSOR_FAULT',message:'Meter unavailable'}}),{status:409});
      await assert.rejects(api.getDevices(), /^Error: Meter unavailable$/);
      globalThis.fetch=async()=>new Response(JSON.stringify({error:{code:'UNEXPECTED'}}),{status:502});
      await assert.rejects(api.getDevices(), /^Error: HTTP 502$/);
    } finally {globalThis.fetch=nativeFetch;}
    console.log('PASS: actual frontend API client -> real backend: auth, device/channel, V1 telemetry, dashboard/history, OFF/ACK, key rotation, delete, readable structured errors; reset endpoints correctly report unavailable.');
  } finally {await h.close(); delete globalThis.sessionStorage;globalThis.fetch=originalFetch;}
}
main().catch(e=>{console.error(e.message); console.error((e.stack||'').split('\n').filter(line=>line.includes('frontend_backend_contract.cjs')).join('\n')); process.exitCode=1;});
