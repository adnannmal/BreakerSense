// Scheduled pruning of raw readings_log history (replaces the old random 1%-of-requests DELETE).
// Labeled appliance recordings live in ml_session_readings and are never pruned here.
const { config } = require("../config");

async function pruneReadingsLog(pool, days = config().readingsRetentionDays) {
  const r = await pool.query(`DELETE FROM readings_log WHERE created_at < NOW() - make_interval(days => $1::int)`, [days]);
  return r.rowCount;
}

// Telemetry idempotency receipts only need to outlive any realistic firmware retry window.
async function pruneTelemetryReceipts(pool, hours = config().telemetryReceiptRetentionHours) {
  const r = await pool.query(`DELETE FROM telemetry_receipts WHERE received_at < NOW() - make_interval(hours => $1::int)`, [hours]);
  return r.rowCount;
}

function startRetentionJob(pool, { intervalMs = 60 * 60 * 1000 } = {}) {
  const run = () =>
    Promise.all([pruneReadingsLog(pool), pruneTelemetryReceipts(pool)])
      .then(([n, m]) => (n || m) && console.log(`Retention: pruned ${n} readings_log rows, ${m} telemetry receipts`))
      .catch((e) => console.error("Retention job error:", e.message));
  const timer = setInterval(run, intervalMs);
  timer.unref();
  setTimeout(run, 30_000).unref();
  return timer;
}

module.exports = { pruneReadingsLog, pruneTelemetryReceipts, startRetentionJob };
