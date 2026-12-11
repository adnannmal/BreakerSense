const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('../../test-support/harness');
let h, owner, other, device;
before(async () => { h = await startHarness(); owner = await h.registerUser(); other = await h.registerUser(); });
after(async () => { if (h) await h.close(); });
const setup = (body, token = owner.token) => h.request('POST', '/api/equipment/setup', { token, body });
test('one setup transaction creates a panel, device and first circuit with no orphan', async () => {
  const r = await setup({ panel_name: 'Demo panel', device_name: 'Main device', circuits: [{ name: 'Lighting' }] });
  assert.equal(r.status, 201, JSON.stringify(r.body)); device = r.body;
  assert.ok(device.api_key); assert.equal(device.circuits.length, 1);
  const [d] = await h.q('SELECT * FROM devices WHERE device_id=$1', [device.device_id]);
  assert.equal(String(d.panel_id), device.panel_id); assert.notEqual(d.api_key_hash, device.api_key);
  const [c] = await h.q('SELECT * FROM breakers WHERE controller_id=$1', [device.device_id]);
  assert.equal(String(c.panel_id), device.panel_id); assert.equal(c.name, 'Lighting');
  const listing = await h.request('GET', '/api/panels', { token: owner.token });
  assert.equal(listing.body.unassigned_breakers.length, 0);
});
test('a second circuit belongs to its existing device and panel and cannot exceed hardware capacity', async () => {
  const path = `/api/equipment/${device.device_id}/circuits`;
  const r = await h.request('POST', path, { token: owner.token, body: { name: 'Lionel', measurement_scope: 'transformer_assembly_ac_input' } });
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.channel_number, 2);
  const [c] = await h.q('SELECT panel_id,ml_inference FROM breakers WHERE breaker_id=$1', [r.body.breaker_id]);
  assert.equal(String(c.panel_id), device.panel_id); assert.equal(c.ml_inference, 'disabled');
  assert.equal((await h.request('POST', path, { token: owner.token, body: { name: 'Third' } })).status, 409);
  assert.equal((await h.request('POST', path, { token: other.token, body: { name: 'Stolen' } })).status, 404);
});
test('missing panel, oversized channel lists and foreign panels never leave partial equipment', async () => {
  const initial = (await h.q('SELECT COUNT(*)::int AS n FROM devices'))[0].n;
  assert.equal((await setup({ device_name: 'Missing panel', circuits: [{ name: 'One' }] })).status, 400);
  assert.equal((await setup({ panel_name: 'Too many', device_name: 'No device', circuits: [{ name: '1' }, { name: '2' }, { name: '3' }] })).status, 400);
  assert.equal((await setup({ panel_id: device.panel_id, device_name: 'Foreign', circuits: [{ name: 'Circuit' }] }, other.token)).status, 404);
  assert.equal((await h.q('SELECT COUNT(*)::int AS n FROM devices'))[0].n, initial);
  assert.equal((await h.q("SELECT COUNT(*)::int AS n FROM panels WHERE name='Too many'"))[0].n, 0);
});
