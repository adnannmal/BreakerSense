import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient } from '../api.js';
import { applianceView } from './applianceView.js';

const now = Date.parse('2026-12-11T12:00:00Z');
const iso = age => new Date(now - age).toISOString();
const breaker = { breaker_id: 'esp32-1', name: 'Lighting', control_status: { state: 'ON' },
  health: { controller_online: true, sensor_status: 'online' }, latest: { stale: false, power: 62.2 },
  capabilities: { ml_inference: 'enabled', measurement_scope: 'appliance_outlet' } };
const response = { breaker_id: 'esp32-1', status: 'PREDICTED', appliance_label: 'lamp', is_unknown: false,
  max_guess_age_seconds: 60, reading: { power_w: 62.2, measured_at: iso(1000) },
  guess: { appliance_label: 'lamp', is_unknown: false, power_w: 62.2, predicted_at: iso(2000), measured_at: iso(2000) } };
const view = (r = response, b = breaker, extra = {}) => applianceView({ breaker: b, response: r, now, ...extra });

test('the actual current-guess API envelope displays the predicted lamp', async () => {
  const client = createApiClient({ baseUrl: 'https://api.test', getToken: () => 'test-token',
    fetchImpl: async url => {
      assert.equal(url, 'https://api.test/api/ml/breakers/esp32-1/current-guess');
      return { ok: true, status: 200, text: async () => JSON.stringify(response) };
    } });
  const result = view(await client.getMlCurrentGuess('esp32-1'));
  assert.equal(result.state, 'identified');
  assert.equal(result.title, 'lamp');
});

test('a fresh 2 W charger is above the backend load floor and is identified', () => {
  const r = { ...response, appliance_label: 'phone charger', guess: { ...response.guess, power_w: 2 } };
  assert.equal(view(r, { ...breaker, latest: { stale: false, power: 2 } }).title, 'phone charger');
  assert.equal(view(r, { ...breaker, latest: { stale: false, power: 0.5 } }).state, 'no_load');
});

test('unknown is an explicit result and never becomes a confident label', () => {
  const r = { ...response, status: 'UNKNOWN', is_unknown: true, appliance_label: 'Unknown' };
  assert.equal(view(r).state, 'unknown');
  assert.equal(view(r).title, 'Unknown appliance');
});

test('waiting and model/data errors do not reuse a previous prediction', () => {
  assert.equal(view({ ...response, status: 'WAITING' }).state, 'waiting');
  assert.equal(view({ ...response, status: 'LEARNING' }).state, 'learning');
  assert.equal(view({ ...response, status: 'NO_RECENT_DATA' }).state, 'unavailable');
  assert.equal(view(response, breaker, { failed: true }).state, 'unavailable');
});

test('a different circuit or a changed load cannot show the old appliance', () => {
  assert.equal(view({ ...response, breaker_id: 'other-circuit' }).state, 'waiting');
  assert.equal(view(response, { ...breaker, latest: { stale: false, power: 8 } }).state, 'waiting');
});

test('missing, expired, future or stale prediction metadata cannot identify an appliance', () => {
  for (const guess of [null, { ...response.guess, power_w: null }, { ...response.guess, predicted_at: undefined },
    { ...response.guess, predicted_at: iso(61000) }, { ...response.guess, predicted_at: iso(-6000) },
    { ...response.guess, measured_at: iso(31000) }]) {
    assert.equal(view({ ...response, guess }).state, 'waiting');
  }
  assert.equal(view({ ...response, reading: { ...response.reading, measured_at: iso(31000) } }).state, 'unavailable');
});

test('the server freshness limit is honored', () => {
  assert.equal(view({ ...response, max_guess_age_seconds: 1 }).state, 'waiting');
});

test('OFF, tripped, disconnected, stale and disabled circuits never show an old label', () => {
  for (const state of ['OFF', 'TRIPPED']) assert.equal(view(response, { ...breaker, control_status: { state } }).state, 'off');
  assert.equal(view(response, { ...breaker, health: { controller_online: false } }).state, 'unavailable');
  assert.equal(view(response, { ...breaker, latest: { stale: true, power: 62 } }).state, 'unavailable');
  assert.equal(view(response, { ...breaker, capabilities: { ml_inference: 'disabled' } }).state, 'disabled');
});
