const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { apiError } = require('../middleware/errors');
const { faultEmail, warningEmail, verificationEmail, testEmail } = require('../services/email/templates');
const { renderEmail } = require('../services/email/design');
function createEmailPreviewRouter() {
  const router = express.Router(); router.use(requireAuth);
  router.get('/preview/:kind', (req, res) => {
    const ctx = { breaker_id:'example-circuit', breaker_name:'Lighting', panel_name:'Demo Panel', controller_id:'example-device', channel_number:1, reported_output_state:'OFF' };
    const at = new Date().toISOString();
    let message, kind;
    switch (req.params.kind) {
      case 'fault': kind='FAULT_TRIPPED'; message=faultEmail(ctx,{fault_code:'OVER_POWER',measured:{power_w:81.2},limit_values:{power_w:75},occurred_at:at,received_at:at,reported_output_state:'OFF',latched:true},kind);break;
      case 'recovery': kind='FAULT_RESET';message=faultEmail(ctx,{occurred_at:at,received_at:at,reported_output_state:'OFF',latched:false},kind);break;
      case 'warning': kind='WARNING_OPENED';message=warningEmail(ctx,{metric:'power',unit:'W',observed_value:65,threshold_value:60,severity:'Medium',created_at:at},'OPENED');break;
      case 'verification':kind='VERIFY';message=verificationEmail('ABCD1234',30);break;
      case 'test':kind='TEST';message=testEmail();break;
      default:return apiError(res,404,'PREVIEW_NOT_FOUND','Choose a fault, recovery, warning or verification preview.');
    }
    res.set('Cache-Control','no-store');
    return res.json({...message,html:renderEmail({...message,kind,notificationId:'example-preview'}),preview:true});
  });
  return router;
}
module.exports = { createEmailPreviewRouter };
