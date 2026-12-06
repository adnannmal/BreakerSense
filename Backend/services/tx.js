// Transaction helpers.
//
// withTransaction(pool, fn): runs fn(client) between BEGIN and COMMIT on ONE pooled connection.
// Any throw rolls back and is re-thrown, so a caller can never acknowledge storage that failed.
//
// withSavepoint(client, name, fn): for optional work inside a transaction (e.g. appliance
// classification). If fn throws, only that work is rolled back; the outer transaction stays
// usable. Returns { ok, value } or { ok: false, error }. Never throws for fn's errors.
//
// Never send network traffic (email, webhooks) inside a transaction: outbox rows are committed
// here and a separate worker sends them afterwards.

async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const SAVEPOINT_RE = /^[a-z_][a-z0-9_]{0,30}$/;

async function withSavepoint(client, name, fn) {
  if (!SAVEPOINT_RE.test(name)) throw new Error("invalid savepoint name");
  await client.query(`SAVEPOINT ${name}`);
  try {
    const value = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return { ok: true, value };
  } catch (error) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return { ok: false, error };
  }
}

module.exports = { withTransaction, withSavepoint };
