// Isolated full-stack simulator. Never opens a serial port or uses production keys.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {once} = require('node:events');
const {pathToFileURL} = require('node:url');
const {ROOT,backend,output} = require('./paths.cjs');
const {seedModel} = require('./seed.cjs');
const {writeReport} = require('./report.cjs');
const {startHarness} = backend('test-support/harness');
const PROFILES={
  lamp:{power:60,pf:.99},charger:{power:6,pf:.55},fan:{power:45,pf:.8},
  kettle:{power:1450,pf:1},heater:{power:900,pf:1},microwave:{power:1150,pf:.92},
  unknown:{power:330,pf:.67}
};
async function main(){
  const h=await startHarness({env:{ML_LIVE_INTERVAL_SECONDS:'15'}});
  let vite,control,timer,running=false,closing=false;
  const state={scenario:'lamp',output:false,latched:false,fault:'none',sensorFault:false,linkDown:false,backendPaused:false,
    samples:0,power_w:0,energy_kwh:0,lastServerAt:Date.now(),lastTick:Date.now(),lastError:null,lastCommand:null,history:[]};
  let previousGuess=null;
  let frontendPort=Number(process.env.SYSTEM_FRONTEND_PORT||5180);
  let controlPort=Number(process.env.SYSTEM_CONTROL_PORT||5181);
  const metaPath=process.env.SYSTEM_META_PATH||output('live-server.json');
  const id='local-system-controller';
  const email='local-system-test@example.test';
  const password='correct-horse-battery'; // Fixed fake account in the disposable local DB only.
  const stop=async()=>{
    if(closing)return;closing=true;clearInterval(timer);
    while(running)await new Promise(r=>setTimeout(r,20));
    if(vite)await vite.close();
    if(control)await new Promise(r=>control.close(r));
    await h.close();
    fs.writeFileSync(metaPath,JSON.stringify({status:'STOPPED',pid:process.pid},null,2));
  };
  process.on('SIGINT',()=>stop().catch(console.error));
  process.on('SIGTERM',()=>stop().catch(console.error));
  try{
    const owner=await h.registerUser(email);
    const key=await h.addDevice(owner.token,id,{nickname:'LOCAL TEST ONLY',channel:'Simulated circuit',power_threshold:1200});
    const trained=await seedModel(h,owner,id);
    writeReport({status:'EVALUATED',data_kind:'SYNTHETIC DEMO',scope:'Demo model only; these accuracy scores are not real-appliance accuracy.',
      metrics:trained.metrics,dataset:trained.dataset},output('ml-demo-report.json'));
    async function tick(){
      if(running||closing)return;running=true;
      try{
        const now=Date.now();
        if(state.output&&(state.sensorFault||state.linkDown||now-state.lastServerAt>=15000)){
          state.output=false;state.latched=true;
        }
        const profile=PROFILES[state.scenario];
        const power=state.output?profile.power:0;
        state.energy_kwh+=power*Math.max(0,now-state.lastTick)/3600000000;
        state.lastTick=now;state.power_w=power;
        if(state.linkDown||state.backendPaused)return;
        const channel=state.sensorFault?{channel_index:1,sensor_ok:false,reported_output_state:'OFF'}:
          {channel_index:1,sensor_ok:true,reported_output_state:state.output?'ON':'OFF',
            voltage_v:120,current_a:power/(120*profile.pf),power_w:power,power_factor:power?profile.pf:0,
            frequency_hz:60,energy_kwh:state.energy_kwh};
        const telemetry=await h.telemetry(key,{controller_id:id,sequence:++state.samples,channels:[channel]});
        if(telemetry.status!==200)throw new Error(`Local telemetry HTTP ${telemetry.status}`);
        const poll=await h.request('POST','/api/device/v1/commands/poll',{apiKey:key,body:{controller_id:id}});
        if(poll.status!==200)throw new Error(`Local poll HTTP ${poll.status}`);
        state.lastServerAt=Date.now();
        for(const command of poll.body.commands){
          const blocked=command.action==='ON'&&(state.latched||state.sensorFault);
          if(!blocked)state.output=command.action==='ON';
          const result=blocked?'REJECTED':'APPLIED';
          const ack=await h.request('POST',`/api/device/v1/commands/${command.command_id}/ack`,{apiKey:key,
            body:{controller_id:id,result,reported_output_state:state.output?'ON':'OFF',physical_feedback_state:'UNKNOWN',
              ...(blocked?{reason:'Simulated fault latched; local simulator reset required'}:{})}});
          if(ack.status!==200)throw new Error(`Local ACK HTTP ${ack.status}`);
          state.lastCommand={id:command.command_id,action:command.action,status:result};
        }
        const guess=await h.request('GET',`/api/ml/breakers/${id}/current-guess`,{token:owner.token});
        const label=guess.body.appliance_label;
        state.history.push({at:new Date().toISOString(),power_w:power,expected:state.output?state.scenario:'none',
          status:guess.body.status,guess:label,confidence:guess.body.confidence});
        state.history=state.history.slice(-60);
        const text=`${guess.body.status}:${label}`;
        if(text!==previousGuess){console.log(`Local simulator: ${power} W -> ${text}`);previousGuess=text;}
        state.lastError=null;
      }catch(error){state.lastError=error.message;state.output=false;state.latched=true;}
      finally{running=false;}
    }
    async function snapshot(){
      const [guess,model,dashboard,commands]=await Promise.all([
        h.request('GET',`/api/ml/breakers/${id}/current-guess`,{token:owner.token}),
        h.request('GET','/api/ml/model-status',{token:owner.token}),
        h.request('GET',`/api/dashboard/${id}`,{token:owner.token}),
        h.request('GET',`/api/breakers/${id}/commands`,{token:owner.token})]);
      return {scope:'LOCAL SIMULATED SYSTEM ONLY. No real ESP32 or Railway connection.',
        frontend:`http://127.0.0.1:${frontendPort}`,controller:{...state,history:undefined},
        model:model.body,guess:guess.body,alerts:dashboard.body.alerts||[],commands:commands.body.commands||[],history:state.history,
        accuracy_note:'Live rows are correlated demo readings, not independent accuracy trials. Use the session-level evaluation report.'};
    }
    control=http.createServer(async(req,res)=>{
      res.setHeader('Content-Type','application/json');
      res.setHeader('Cache-Control','no-store');
      try{
        const route=new URL(req.url,'http://127.0.0.1').pathname;
        if(req.method==='GET'&&route==='/'){
          res.setHeader('Content-Type','text/html; charset=utf-8');
          return res.end(fs.readFileSync(path.join(__dirname,'control.html'),'utf8').replaceAll('__FRONTEND_PORT__',String(frontendPort)));
        }
        if(req.method==='GET'&&route==='/state')return res.end(JSON.stringify(await snapshot()));
        if(req.method==='GET'&&route==='/report'){
          res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(fs.readFileSync(output('ml-demo-report.html')));
        }
        if(req.method!=='POST'){res.statusCode=404;return res.end(JSON.stringify({error:'Not found'}));}
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw new Error('Control request too large');}
        const body=raw?JSON.parse(raw):{};
        if(route==='/scenario'){
          if(!PROFILES[body.name])throw new Error('Unknown local scenario');
          if(state.latched||state.sensorFault||state.linkDown||state.backendPaused)throw new Error('Clear the fault, then reset the simulated latch first');
          state.scenario=body.name;state.output=true;
        }else if(route==='/fault'){
          if(!['none','sensor','link','backend'].includes(body.kind))throw new Error('Unknown fault');
          state.fault=body.kind;state.sensorFault=body.kind==='sensor';state.linkDown=body.kind==='link';state.backendPaused=body.kind==='backend';
          if(state.sensorFault||state.linkDown){state.output=false;state.latched=true;}
        }else if(route==='/reset'){
          if(state.fault!=='none'||state.output||Date.now()-state.lastServerAt>=15000)throw new Error('Reset requires recovered health and simulated output OFF');
          state.latched=false;
        }else if(route==='/command'){
          if(!['ON','OFF'].includes(body.action))throw new Error('Action must be ON or OFF');
          const command=await h.request('POST',`/api/breakers/${id}/commands`,{token:owner.token,body:{action:body.action}});
          res.statusCode=command.status;return res.end(JSON.stringify(command.body));
        }else if(route==='/stop'){
          res.end(JSON.stringify({status:'stopping'}));setTimeout(()=>stop().catch(console.error),50);return;
        }else{res.statusCode=404;return res.end(JSON.stringify({error:'Not found'}));}
        res.end(JSON.stringify({status:'ok'}));
      }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message}));}
    });
    control.listen(controlPort,'127.0.0.1');await once(control,'listening');
    controlPort=control.address().port;
    const frontend=path.join(ROOT,'Frontend');process.chdir(frontend);
    process.env.VITE_API_URL='/backend';process.env.VITE_BACKEND_PROXY_TARGET=h.base;
    const {createServer}=await import(pathToFileURL(path.join(frontend,'node_modules/vite/dist/node/index.js')).href);
    vite=await createServer({root:frontend,mode:'system-test',server:{host:'127.0.0.1',port:frontendPort,strictPort:true,open:false,
      proxy:{'/backend':{target:h.base,changeOrigin:true,rewrite:p=>p.replace(/^\/backend/,'')}},
      headers:{'Content-Security-Policy':"connect-src 'self' ws://127.0.0.1:* ws://localhost:*; form-action 'self'"}}});
    await vite.listen();
    frontendPort=vite.httpServer.address().port;
    if(vite.config.server.proxy['/backend'].target!==h.base)throw new Error('Frontend proxy escaped the isolated backend');
    await tick();timer=setInterval(tick,3000);
    const meta={status:'RUNNING',pid:process.pid,control:`http://127.0.0.1:${controlPort}`,frontend:`http://127.0.0.1:${frontendPort}`,
      backend:h.base,email,password,scope:'Disposable fake account and database. Simulated controller; no hardware or Railway access.'};
    fs.writeFileSync(metaPath,JSON.stringify(meta,null,2));
    console.log(JSON.stringify(meta,null,2));
  }catch(error){await stop();throw error;}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
