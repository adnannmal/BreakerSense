import test from 'node:test';
import assert from 'node:assert/strict';
import { getControllerControlSupport, isBoundedFirmware } from './breakerControl.js';

test('public demo profile shows bounded controls only with matching verified server capabilities', () => {
  const controller = { controller_id: 'fixture', firmware_version: 'pzem-v1-dual-protect-11' };
  const capabilities = { profile_verified: true, remote_on_off: true, firmware_version: controller.firmware_version };
  assert.deepEqual(getControllerControlSupport(controller, 'fixture', 2, capabilities), {
    channelSupported: true, onSupported: true, boundedDemo: true,
  });
  for (const caps of [{ ...capabilities, profile_verified: false }, { ...capabilities, firmware_version: 'other' }]) {
    assert.equal(getControllerControlSupport(controller, 'fixture', 2, caps).onSupported, false);
  }
  assert.equal(getControllerControlSupport(controller, 'fixture', 2).onSupported, false);
});

test('public and private demo labels are exact, not arbitrary firmware prefixes', () => {
  assert.equal(isBoundedFirmware('pzem-v1-dual-protect-11'), true);
  assert.equal(isBoundedFirmware('pzem-v1-dual-protect-10-local'), true);
  assert.equal(isBoundedFirmware('pzem-v1-dual-protect-11-fake'), false);
  assert.equal(isBoundedFirmware('pzem-v1-dual-protect-110'), false);
});
