export function summarizePowerContinuity(samples) {
  const successful = samples.filter(s => !s.error && Number.isFinite(Date.parse(s.last_seen_at)));
  const contacts = [...new Set(successful.map(s => Date.parse(s.last_seen_at)))].sort((a,b) => a-b);
  const gaps = contacts.slice(1).map((at,i) => at-contacts[i]);
  const attempts = samples.map(s => Date.parse(s.started_at)).filter(Number.isFinite);
  const observationGaps = attempts.slice(1).map((at,i) => at-attempts[i]);
  const ages = successful.map(s => s.seconds_since_seen).filter(Number.isFinite);
  const states = successful.flatMap(s => s.breakers || []);
  return {
    polls: samples.length, successful_polls: successful.length,
    errors: samples.filter(s => s.error).length,
    distinct_heartbeats: contacts.length,
    longest_server_heartbeat_gap_ms: gaps.length ? Math.max(...gaps) : null,
    longest_observer_poll_gap_ms: observationGaps.length ? Math.max(...observationGaps) : null,
    maximum_reported_contact_age_s: ages.length ? Math.max(...ages) : null,
    server_offline_observations: successful.filter(s => s.online === false).length,
    both_channels_observed: [1,2].every(n => states.some(s => s.channel === n)),
    all_observed_outputs_off: states.length > 0 && states.every(s => s.output === 'OFF'),
    first_server_contact: contacts.length ? new Date(contacts[0]).toISOString() : null,
    last_server_contact: contacts.length ? new Date(contacts.at(-1)).toISOString() : null,
    limits: 'Two-second observer polling and about three-second firmware reporting. Heartbeat gaps are not precise power-outage durations; a short reboot cannot be excluded without independent uptime/boot evidence.'
  };
}
