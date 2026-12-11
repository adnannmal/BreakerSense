const {test}=require('node:test');
const assert=require('node:assert/strict');
const {renderEmail,publicUrl}=require('../services/email/design');
const {faultEmail,verificationEmail}=require('../services/email/templates');
test('fault design preserves the measured value, limit, units and OFF state',()=>{
 const text=faultEmail({breaker_name:'Lighting',breaker_id:'b1',controller_id:'d1',channel_number:1},{fault_code:'OVER_POWER',measured:{power_w:81.2},limit_values:{power_w:75},reported_output_state:'OFF',latched:true,occurred_at:new Date(),received_at:new Date()},'FAULT_TRIPPED');
 const html=renderEmail({...text,notificationId:'test-reference'});
 for(const value of ['Lighting switched off','Power 81.2W','Power 75W','Circuit OFF','Reset required','test-reference'])assert.ok(html.includes(value),value);
 assert.ok(!html.includes('<script'));
});
test('untrusted names and text are escaped in HTML and attributes',()=>{
 const html=renderEmail({subject:'<script>alert(1)</script>',text:'Breaker: <img src=x onerror="alert(1)">\nPanel: <svg/onload=alert(1)>',notificationId:'" onmouseover="x'});
 assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<svg/'));assert.ok(html.includes('&lt;img'));
 assert.ok(html.includes('&quot; onmouseover=&quot;x'));
});
test('verification codes and recovery stay distinct from electrical trip mail',()=>{
 const verification=renderEmail(verificationEmail('123456',10));assert.ok(verification.includes('123456'));assert.ok(verification.includes('VERIFY YOUR EMAIL'));
 const recovered=renderEmail({subject:'[BreakerSense] Fault reset reported on Lighting',text:'Breaker: Lighting\nReported output state: OFF\nFault latched: no'});
 assert.ok(recovered.includes('Fault cleared · Circuit stays OFF'));assert.ok(!recovered.includes('Circuit ON'));
});

test('current eight-character verification codes render fully in the styled email',()=>{
 for(const code of ['AB7D2K9P','12345678']){
  const html=renderEmail(verificationEmail(code,30));
  assert.ok(html.includes('>'+code+'</div>'), 'The complete current verification code must be prominent');
  assert.ok(html.includes('VERIFY YOUR EMAIL'));
  assert.ok(!html.includes('Test message · No hardware event'));
 }
});
test('mail links refuse script or unrelated insecure origins',()=>{
 assert.equal(publicUrl('javascript:alert(1)'),'https://breakersense.up.railway.app');
 assert.equal(publicUrl('http://example.com'),'https://breakersense.up.railway.app');
 assert.equal(publicUrl('https://example.com/a'),'https://example.com');
});

test('unknown output reports never claim that the circuit is off',()=>{
 const html=renderEmail({kind:'FAULT_TRIPPED',text:'Breaker: Lighting\nReported output state: UNKNOWN\nFault latched: unknown'});
 assert.ok(html.includes('Output unconfirmed'));assert.ok(!html.includes('Circuit OFF'));assert.ok(!html.includes('Lighting switched off'));
 const reset=renderEmail({kind:'FAULT_RESET',text:'Breaker: Lighting\nReported output state: UNKNOWN'});
 assert.ok(!reset.includes('Circuit stays OFF'));assert.ok(reset.includes('Check output status'));
});
