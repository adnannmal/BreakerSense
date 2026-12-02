const fs = require('node:fs');
const path = require('node:path');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const percent = value => value == null ? 'Not measured' : `${(100*value).toFixed(1)}%`;
function writeReport(report, filename) {
  fs.mkdirSync(path.dirname(filename),{recursive:true});
  fs.writeFileSync(filename,JSON.stringify(report,null,2));
  const m = report.metrics || {};
  const confusion = m.holdout?.confusion;
  const table = confusion ? `<table><thead><tr><th>Actual / predicted</th>${confusion.columns.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${confusion.rows.map((r,i)=>`<tr><th>${esc(r)}</th>${confusion.matrix[i].map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const htmlFile=/\.json$/.test(filename)?filename.replace(/\.json$/,'.html'):filename+'.html';
  fs.writeFileSync(htmlFile,`<!doctype html><html><head><meta charset="utf-8"><title>BreakerSense ML test report</title><style>body{font:16px system-ui;max-width:1050px;margin:35px auto;padding:0 20px}table{border-collapse:collapse}th,td{border:1px solid #bbb;padding:10px}pre{white-space:pre-wrap}strong{color:#943b00}</style></head><body><h1>BreakerSense ML test report</h1><p><strong>Data: ${esc(report.data_kind)}. ${esc(report.scope)}</strong></p><p>Status: ${esc(report.status)}</p><ul><li>Held-out accuracy: ${percent(m.holdout?.accuracy)} (${m.holdout?.n ?? 0} recordings)</li><li>Leave-one-session-out accuracy: ${percent(m.leave_one_session_out?.accuracy)}</li><li>Power-only baseline accuracy: ${percent(m.baseline_power_only?.accuracy)}</li><li>Held-out macro F1: ${m.holdout?.macro_f1 ?? 'Not measured'}</li><li>Unknown-load detection: ${percent(m.open_set?.unknown_detection_rate)} (${m.open_set?.n ?? 0} recordings)</li><li>Evaluation unit: independent recording session</li></ul><p>Small or synthetic test sets do not establish real-world accuracy. Live match percentages are not calibrated probabilities.</p>${table}<h2>Details</h2><pre>${esc(JSON.stringify(report,null,2))}</pre></body></html>`);
}
module.exports = {writeReport};
