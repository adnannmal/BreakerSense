// Automated full-stack scenarios against the disposable simulator, never hardware.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {output}=require('./paths.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
  let child,base;
  const events=[];
  const log=fs.openSync(output('live-scenarios-server.log'),'w');
  async function request(route,body){
    const response=await fetch(base+route,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok)throw new Error(`${route}: ${data.error?.message||data.error||response.status}`);
    return data;
  }
  async function until(name,predicate,timeout=45000){
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline){
      const value=await request('/state');
      if(predicate(value)){events.push({name,status:'PASS'});console.log('PASS: '+name);return value;}
      await sleep(1000);
    }
    throw new Error('Timed out: '+name);
  }
  try{
    if(process.argv.includes('--start')){
      const meta=output(`automated-server-${Date.now()}.json`);
      child=spawn(process.execPath,[path.join(__dirname,'serve.cjs')],{cwd:__dirname,windowsHide:true,
        stdio:['ignore',log,log],env:{...process.env,SYSTEM_FRONTEND_PORT:'0',SYSTEM_CONTROL_PORT:'0',SYSTEM_META_PATH:meta}});
      const deadline=Date.now()+20000;
      while(Date.now()<deadline){
        if(child.exitCode!==null)throw new Error('Local simulator exited during startup; inspect live-scenarios-server.log');
        if(fs.existsSync(meta)){
          const state=JSON.parse(fs.readFileSync(meta,'utf8'));
          if(state.status==='RUNNING'){base=state.control;break;}
        }
        await sleep(300);
      }
      if(!base)throw new Error('Local simulator did not become ready');
    }else{
      const index=process.argv.indexOf('--url');base=index<0?'http://127.0.0.1:5181':process.argv[index+1];
    }
    if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw new Error('Only localhost simulator URLs are allowed');
    const initial=await until('model READY and idle NO_LOAD',s=>s.model.status==='READY'&&s.guess.status==='NO_LOAD');
    const page=await fetch(initial.frontend);
    assert.equal(page.status,200);
    const csp=page.headers.get('Content-Security-Policy');assert.ok(csp?.includes("connect-src 'self'"));
    assert.equal((await fetch(initial.frontend+'/backend/health')).status,200);
    events.push({name:'current frontend served with isolated API proxy and network policy',status:'PASS'});
    await request('/scenario',{name:'lamp'});
    await until('lamp load guessed correctly',s=>s.guess.status==='PREDICTED'&&s.guess.appliance_label==='lamp');
    await request('/scenario',{name:'kettle'});
    await until('old lamp guess invalidated after the load changes',s=>s.guess.status==='WAITING');
    await until('kettle guessed and High alert names the current appliance',s=>s.guess.appliance_label==='kettle'&&s.alerts.some(a=>a.severity==='High'&&/kettle/.test(a.message)));
    await request('/scenario',{name:'unknown'});
    await until('unseen load is Unknown',s=>s.guess.status==='UNKNOWN'&&s.guess.appliance_label==='Unknown');
    const command=await request('/command',{action:'OFF'});
    await until('real local command QUEUED -> delivered -> APPLIED with ACK',s=>!s.controller.output&&s.commands.some(c=>c.command_id===command.command_id&&c.status==='APPLIED'&&c.ack_source==='v1_ack'));
    await until('OFF load returns NO_LOAD',s=>s.guess.status==='NO_LOAD');
    await request('/scenario',{name:'lamp'});
    await request('/fault',{kind:'sensor'});
    await until('sensor fault suppresses guesses and latches simulated output OFF',s=>!s.controller.output&&s.controller.latched&&s.guess.status==='NO_RECENT_DATA');
    await request('/fault',{kind:'none'});
    await until('sensor recovery does not automatically restart',s=>!s.controller.output&&s.controller.latched&&s.guess.status==='NO_LOAD');
    await request('/reset',{});
    await request('/scenario',{name:'lamp'});
    await request('/fault',{kind:'backend'});
    await until('simulated backend lease expires with output OFF and latched',s=>!s.controller.output&&s.controller.latched,24000);
    await request('/fault',{kind:'none'});
    await until('backend recovery stays OFF and latched',s=>!s.controller.output&&s.controller.latched&&Date.now()-s.controller.lastServerAt<5000);
    await request('/reset',{});
    await request('/scenario',{name:'lamp'});
    await request('/fault',{kind:'link'});
    await until('simulated link loss switches output OFF',s=>!s.controller.output&&s.controller.latched&&s.controller.linkDown);
    await request('/fault',{kind:'none'});
    await until('link recovery stays OFF and latched',s=>!s.controller.output&&s.controller.latched&&Date.now()-s.controller.lastServerAt<5000);
    await request('/reset',{});
    fs.writeFileSync(output('live-scenarios-summary.json'),JSON.stringify({status:'PASS',
      scope:'Real local backend/ML/frontend proxy; simulated controller and measurements. Not a hardware test or real-data accuracy result.',events},null,2));
    console.log(`PASS: ${events.length} isolated live-system checks.`);
  }finally{
    if(child){
      if(base)try{await request('/stop',{});}catch{}
      if(child.exitCode===null){const timer=setTimeout(()=>child.kill(),8000);await once(child,'exit');clearTimeout(timer);}
    }
    fs.closeSync(log);
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
