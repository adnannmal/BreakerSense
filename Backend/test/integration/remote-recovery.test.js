const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('../../test-support/harness');
const { REMOTE_DUAL_CONTROL, registerVerifiedProfile, unregisterProfile } = require('../../services/controlStatus');
const version = 'pzem-v1-remote-12-local';
const id = 'remote-fixture';
const password = 'correct-horse-battery';
let h, owner, other, key, sequence = 0, boot = 'aaaaaaaaaaaaaaaa';
const send = (extra = {}, envelope = {}) => h.telemetry(key, {
  controller_id: id, sequence: ++sequence, recorded_at: new Date().toISOString(), firmware_version: version, control_boot_id: boot,
  channels: [{ channel_index: 1, sensor_ok: true, reported_output_state: 'OFF',
    voltage_v: 120, current_a: 0, power_w: 0, energy_kwh: 1, frequency_hz: 60,
    power_factor: 0, fault_state: 'CLEAR', fault_latched: false,
    protection_config_version: 1, control_enabled: true, ...extra }], ...envelope,
});
const request = (method, suffix, body, token = owner.token) => h.request(method, `/api/breakers/${id}${suffix}`, { token, body });
const poll = () => h.request('POST', '/api/device/v1/commands/poll', { apiKey: key, body: { controller_id: id, control_boot_id: boot } });
const acknowledgeConfig = (v) => h.request('POST', '/api/device/v1/events', { apiKey: key, body: {
  controller_id: id, events: [{ event_id: `config-${v}`, channel_index: 1,
    event_type: 'PROTECTION_CONFIG_APPLIED', occurred_at: new Date().toISOString(),
    boot_id: boot, uptime_ms: 1000 + v, protection_config_version: v, reported_output_state: 'OFF' }],
}});
before(async () => {
  h = await startHarness({ env: { EMAIL_PROVIDER: 'disabled', RATE_LIMIT_RECOVERY_MAX: '20' } });
  owner = await h.registerUser(); other = await h.registerUser();
  key = await h.addDevice(owner.token, id);
  registerVerifiedProfile(version, REMOTE_DUAL_CONTROL);
  assert.equal((await send({ control_enabled: false, protection_config_version: 0 })).status, 200);
  const p = await poll(); assert.equal(p.status, 200); assert.equal(p.body.protection_configs[0].settings.power_w_max, 75);
  assert.equal((await acknowledgeConfig(1)).status, 200);
  assert.equal((await send()).status, 200);
});
after(async () => { unregisterProfile(version); if (h) await h.close(); });

test('remote profile exposes readiness and remote limits without local arming', async () => {
  const b = (await request('GET', '')).body;
  assert.equal(b.capabilities.local_arming_required, false);
  assert.equal(b.capabilities.remote_fault_reset, true);
  assert.equal(b.capabilities.continuous_control, true);
  assert.equal(b.control_status.control_enabled, true);
  assert.equal(b.protection_config.applied_version, 1);
});
test('ON is bound to the current boot and acknowledged protection version', async () => {
  const r = await request('POST', '/commands', { action: 'ON' }); assert.equal(r.status, 202, JSON.stringify(r.body));
  const [row] = await h.q('SELECT * FROM commands WHERE command_id = $1', [r.body.command_id]);
  assert.equal(row.requested_boot_id, boot); assert.equal(row.requested_protection_version, 1);
  assert.equal((await request('POST', '/commands', { action: 'OFF' })).status, 202);
});
test('regular command endpoint cannot bypass password recovery', async () => {
  for (const action of ['RECOVER', 'ENABLE', 'PAUSE']) {
    const r = await request('POST', '/commands', { action, password }); assert.equal(r.status, 400);
  }
});
test('recovery checks ownership and current password without leaking or queuing credentials', async () => {
  assert.equal((await request('POST', '/recovery', { action: 'ENABLE', password }, other.token)).status, 404);
  assert.equal((await request('POST', '/recovery', { action: 'ENABLE' })).status, 400);
  const wrong = await request('POST', '/recovery', { action: 'ENABLE', password: 'wrong-password' });
  assert.equal(wrong.status, 403); assert.equal(wrong.body.error.code, 'PASSWORD_INCORRECT');
  assert.equal((await h.q("SELECT COUNT(*)::int AS n FROM commands WHERE action = 'ENABLE'"))[0].n, 0);
});
test('recovery is fault-specific and never clears a latch just because it was queued', async () => {
  await send({ fault_state: 'TRIPPED', fault_latched: true, fault_code: 'OVER_POWER', fault_event_id: 'trip-current', control_enabled: false });
  const stale = await request('POST', '/recovery', { action: 'RECOVER', password, fault_event_id: 'trip-old' });
  assert.equal(stale.status, 409); assert.equal(stale.body.error.code, 'FAULT_CHANGED');
  const r = await request('POST', '/recovery', { action: 'RECOVER', password, fault_event_id: 'trip-current' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const b = (await request('GET', '')).body; assert.equal(b.control_status.latched, true);
  const p = await poll(); const c = p.body.commands.find(x => x.command_id === r.body.command_id);
  assert.equal(c.expected_fault_event_id, 'trip-current'); assert.equal(c.control_boot_id, boot);
  assert.equal(JSON.stringify(p.body).includes(password), false);
  const bad = await h.request('POST', `/api/device/v1/commands/${c.command_id}/ack`, { apiKey: key,
    body: { controller_id: id, result: 'APPLIED', reported_output_state: 'ON' } });
  assert.equal(bad.status, 400);
  assert.equal((await h.q('SELECT status FROM commands WHERE command_id=$1', [c.command_id]))[0].status, 'DELIVERED');
  const good = await h.request('POST', `/api/device/v1/commands/${c.command_id}/ack`, { apiKey: key,
    body: { controller_id: id, result: 'APPLIED', reported_output_state: 'OFF' } });
  assert.equal(good.status, 200);
  assert.equal((await request('GET', '')).body.control_status.latched, true);
  await send();
});
test('a new boot cancels old positive commands and old telemetry cannot revive readiness', async () => {
  const on = await request('POST', '/commands', { action: 'ON' }); assert.equal(on.status, 202, JSON.stringify(on.body));
  boot = 'bbbbbbbbbbbbbbbb'; await send({ control_enabled: false });
  assert.equal((await h.q('SELECT status FROM commands WHERE command_id=$1', [on.body.command_id]))[0].status, 'SUPERSEDED');
  await send({ control_enabled: true }, { sequence: sequence - 2, control_boot_id: 'aaaaaaaaaaaaaaaa', firmware_version: 'pzem-v1-dual-protect-11' });
  assert.equal((await h.q('SELECT control_boot_id FROM devices WHERE device_id=$1', [id]))[0].control_boot_id, boot);
  assert.equal((await h.q('SELECT firmware_version FROM devices WHERE device_id=$1', [id]))[0].firmware_version, version);
  assert.equal((await request('POST', '/commands', { action: 'ON' })).status, 409);
  const wrongBoot = await h.request('POST', '/api/device/v1/commands/poll', { apiKey: key, body: { controller_id: id, control_boot_id: 'aaaaaaaaaaaaaaaa' } });
  assert.equal(wrongBoot.status, 409);
  await send();
});
test('limit requests are refused while ON and remain pending until a matching device event', async () => {
  await send({ reported_output_state: 'ON' });
  assert.equal((await request('PUT', '/protection-config', { settings: { power_w_max: 70, trip_delay_ms: 3000 } })).status, 409);
  await send();
  const r = await request('PUT', '/protection-config', { settings: { power_w_max: 70, trip_delay_ms: 3000 } });
  assert.equal(r.status, 202, JSON.stringify(r.body)); assert.equal(r.body.requested.version, 2);
  assert.equal(r.body.applied_version, 1);
  const on = await request('POST', '/commands', { action: 'ON' }); assert.equal(on.status, 409);
  assert.equal((await poll()).body.protection_configs[0].version, 2);
  assert.equal((await acknowledgeConfig(2)).status, 200);
  await send({ protection_config_version: 2 });
  assert.equal((await request('GET', '/protection-config')).body.in_sync, true);
});
test('limiter bounds repeated password guesses per account', async () => {
  let blocked = false;
  for (let i = 0; i < 21; i++) {
    const r = await request('POST', '/recovery', { action: 'ENABLE', password: 'incorrect-password' });
    if (r.status === 429) { blocked = true; break; }
    assert.equal(r.status, 403);
  }
  assert.equal(blocked, true);
});
