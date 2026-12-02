import {createApiClient} from './api.js';
import {summarizePowerContinuity} from './utils/powerContinuity.js';
const api=createApiClient({fetchImpl:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(5000)})});
const element=id=>document.getElementById(id);
const samples=[],events=[];
let running=false,startedAt=null,stoppedAt=null,startClock=0,timer=null;
function render(){
  element('summary').textContent=JSON.stringify({started_at:startedAt,elapsed_s:startedAt?Math.round((Date.now()-Date.parse(startedAt))/1000):0,...summarizePowerContinuity(samples)},null,2);
  element('latest').textContent=JSON.stringify(samples.at(-1)||{},null,2);
  element('markers').textContent=events.map(e=>`${e.at} ${e.description}`).join('\n');
}
function stop(){running=false;stoppedAt=new Date().toISOString();clearTimeout(timer);element('status').textContent='Stopped; results ready to download';element('stop').disabled=true;element('download').disabled=!samples.length;render();}
async function poll(){
  if(!running)return;
  if(performance.now()-startClock>=600000){events.push({at:new Date().toISOString(),description:'Ten-minute automatic stop'});stop();return;}
  const clock=performance.now(),started_at=new Date().toISOString();let snapshot;
  try{
    const c=await api.getController('esp32-1');
    if(c.controller_id!=='esp32-1')throw Error('Unexpected controller identity');
    snapshot={started_at,observed_at:new Date().toISOString(),request_ms:Math.round(performance.now()-clock),controller_id:c.controller_id,firmware_version:c.firmware_version,last_seen_at:c.last_seen_at,seconds_since_seen:c.seconds_since_seen,online:c.online,status:c.status,
      breakers:(c.breakers||[]).filter(b=>['esp32-1','esp32-1-ch2'].includes(b.breaker_id)).map(b=>({id:b.breaker_id,channel:b.channel_number,output:b.reported_contactor_state,sensor_status:b.health?.sensor_status,last_seen_at:b.health?.last_seen_at}))};
  }catch(error){snapshot={started_at,observed_at:new Date().toISOString(),request_ms:Math.round(performance.now()-clock),error:error.message};}
  if(!running)return;
  samples.push(snapshot);render();
  element('status').textContent=snapshot.error?`Observer request failed: ${snapshot.error}`:`Monitoring; latest controller contact age ${snapshot.seconds_since_seen??'unknown'} s; reported ${snapshot.status}`;
  timer=setTimeout(poll,Math.max(0,2000-(performance.now()-clock)));
}
element('start').onclick=()=>{if(startedAt)return;startedAt=new Date().toISOString();startClock=performance.now();running=true;element('start').disabled=true;element('stop').disabled=false;element('mark').disabled=false;events.push({at:startedAt,description:'Baseline monitoring started; computer USB still connected'});poll();};
element('stop').onclick=stop;
element('mark').onclick=()=>{const description=element('event').value.trim();if(!description)return;events.push({at:new Date().toISOString(),description:description.slice(0,300)});element('event').value='';render();};
element('download').onclick=()=>{const payload={test:'PowerBoost / computer USB removal; read-only Railway observation',controller_id:'esp32-1',started_at:startedAt,stopped_at:stoppedAt,summary:summarizePowerContinuity(samples),events,samples};const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`powerboost-continuity-${startedAt.replace(/[:.]/g,'-')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
