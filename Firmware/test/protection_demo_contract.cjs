// Software rehearsal only. Synthetic electrical data, disposable DB, fake email.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const backend=path.resolve(process.argv[2]);
const fixtures=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const {startHarness}=require(path.join(backend,'test-support/harness'));
const {FakeSender}=require(path.join(backend,'services/email/senders'));
const {EmailWorker}=require(path.join(backend,'services/email/worker'));
(async()=>{
 const h=await startHarness({env:{EMAIL_PROVIDER:'fake'}});
 try{
  const owner=await h.registerUser();
  const key=await h.addDevice(owner.token,'protected-rehearsal');
  await h.addBreaker(owner.token,'protected-rehearsal','protected-rehearsal-2',2);
  const uid=(await h.q('SELECT id FROM users WHERE username=$1',[owner.email]))[0].id;
  await h.q(`INSERT INTO notification_preferences(user_id,email_address,email_verified_at,email_enabled,email_recovery_enabled)
    VALUES($1,'software-rehearsal@example.test',NOW(),true,true)`,[uid]);
  const send=body=>h.request('POST','/api/device/v1/events',{apiKey:key,body:{controller_id:'protected-rehearsal',...body}});
  assert.equal((await send(fixtures.electrical_trip)).body.results[0].result,'ACCEPTED');
  assert.equal((await h.telemetry(key,{controller_id:'protected-rehearsal',...fixtures.electrical_status_trip})).status,200);
  const status=(await h.request('GET','/api/breakers/protected-rehearsal',{token:owner.token})).body;
  assert.equal(status.control_status.state,'TRIPPED');assert.equal(status.control_status.latched,true);
  const other=(await h.request('GET','/api/breakers/protected-rehearsal-2',{token:owner.token})).body;
  assert.equal(other.reported_contactor_state,'ON');assert.equal(other.control_status.latched,false);
  assert.equal((await h.request('POST','/api/breakers/protected-rehearsal/commands',{token:owner.token,body:{action:'ON'}})).status,409);
  const alert=(await h.q("SELECT * FROM alerts WHERE breaker_id='protected-rehearsal' AND metric='fault'"))[0];
  assert.equal(alert.observed_value,60);assert.equal(alert.threshold_value,50);assert.equal(alert.unit,'W');
  const sender=new FakeSender();const worker=new EmailWorker({pool:h.pool,sender});
  await worker.runOnce();assert.equal(sender.sent.length,1);
  assert.match(sender.sent[0].subject,/TRIPPED.*Over-power/);
  assert.match(sender.sent[0].text,/60/);assert.match(sender.sent[0].text,/50/);
  assert.equal((await send(fixtures.electrical_reset)).body.results[0].result,'ACCEPTED');
  assert.equal((await h.telemetry(key,{controller_id:'protected-rehearsal',...fixtures.electrical_status_reset})).status,200);
  await worker.runOnce();assert.equal(sender.sent.length,2);
  assert.equal((await h.q("SELECT fault_latched FROM breakers WHERE breaker_id='protected-rehearsal'"))[0].fault_latched,false);
  assert.equal((await h.q('SELECT COUNT(*)::int n FROM commands'))[0].n,0,'reset never queues ON');
  assert.equal((await h.q('SELECT COUNT(*)::int n FROM email_outbox WHERE status=\'SENT\''))[0].n,2);
  console.log('PASS: synthetic power trip -> independent breaker status -> ON blocked -> fake email -> local reset -> fake recovery email; reset queues no ON.');
 }finally{await h.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
