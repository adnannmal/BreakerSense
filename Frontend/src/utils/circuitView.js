import { reportedBreakerState, protectionOnBlock } from './systemStatus.js';
export function liveValue(breaker, metric) {
  if (!breaker?.health?.controller_online || breaker.health.sensor_status !== 'online' || breaker.latest?.stale !== false) return null;
  const value = breaker.latest?.[metric];
  return typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
}
export function onUnavailable(breaker, error = '') {
  if (error) return 'Waiting for the connection to recover.';
  if (!breaker?.health?.controller_online) return 'Waiting for this device to connect.';
  if (breaker.health.sensor_status !== 'online' || breaker.latest?.stale !== false) return 'Waiting for a fresh meter reading.';
  const protection = protectionOnBlock(breaker); if (protection) return protection;
  if (breaker.capabilities?.profile_verified !== true || breaker.capabilities.remote_on_off !== true) return 'This device is not ready for remote switching.';
  if (breaker.capabilities.continuous_control && (breaker.control_status?.control_enabled !== true || breaker.control_status.control_status_fresh !== true)) return 'Controls are paused. Enable them in Settings.';
  return '';
}
export function circuitState(breaker) {
  return reportedBreakerState(breaker);
}
export function circuitHref(path, breaker) {
  const query = new URLSearchParams({ breaker_id: breaker.breaker_id, controller_id: breaker.controller_id });
  if (breaker.panel_id) query.set('panel_id', breaker.panel_id);
  return `${path}?${query}`;
}
export function displayValue(value, digits = 1) { return value === null || value === undefined ? '—' : Number(value).toFixed(digits); }
