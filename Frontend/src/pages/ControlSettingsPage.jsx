import { useEffect, useState } from 'react';
import { api } from '../api';
import { useResources } from '../context/ResourcesContext';
import { circuitState } from '../utils/circuitView';
import { InterfaceIcon } from '../components/InterfaceIcon';
import EquipmentManager from '../components/EquipmentManager';
import NotificationSettings from '../components/NotificationSettings';
import { AppearanceSettings } from '../components/ThemePicker';

function numberOrNull(value) { if (value === '') return null; const n = Number(value); if (!Number.isFinite(n) || n < 0) throw new Error('Enter a valid non-negative number.'); return n; }
function CircuitDetails({ breaker }) {
  const { hierarchy: h, refresh } = useResources();
  const [name, setName] = useState(breaker.name || ''), [location, setLocation] = useState(breaker.location || '');
  const [scope, setScope] = useState(breaker.capabilities?.measurement_scope || 'appliance_outlet');
  const [ml, setMl] = useState(breaker.capabilities?.ml_inference !== 'disabled');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  async function save(e) {
    e.preventDefault(); setBusy(true); setMessage(''); setError('');
    try { await api.updateBreaker(breaker.breaker_id, { name: name.trim(), location: location.trim() || null, measurement_scope: scope, ml_inference: scope === 'transformer_assembly_ac_input' ? 'disabled' : ml ? 'enabled' : 'disabled' }); await h.refreshPanels({ breakerId: breaker.breaker_id, panelId: breaker.panel_id }); refresh(); setMessage('Circuit details saved. The device display will update when connected.'); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <section className="bs-card" id="circuit-details"><h2>Circuit details</h2><form onSubmit={save}><div className="bs-form-grid"><label>Circuit name<input required maxLength={32} value={name} onChange={e => setName(e.target.value)}/></label><label>Location<input maxLength={100} value={location} onChange={e => setLocation(e.target.value)} placeholder="Optional"/></label></div><label className="bs-field">What does this meter measure?<select value={scope} onChange={e => setScope(e.target.value)}><option value="appliance_outlet">An appliance</option><option value="transformer_assembly_ac_input">A transformer / Lionel input</option><option value="whole_circuit">A whole circuit</option><option value="bench_test_load">A test load</option></select></label><label className="bs-check"><input type="checkbox" checked={scope !== 'transformer_assembly_ac_input' && ml} disabled={scope === 'transformer_assembly_ac_input'} onChange={e => setMl(e.target.checked)}/>Identify connected appliances</label>{scope === 'transformer_assembly_ac_input' && <p className="bs-footnote">Transformer input includes its own losses, so appliance identification stays off.</p>}<div className="bs-action-row"><button className="bs-button primary" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button></div></form>{message && <p className="bs-success" role="status">{message}</p>}{error && <p className="bs-error" role="alert">{error}</p>}</section>;
}
function ProtectionSettings({ breaker }) {
  const { refresh } = useResources();
  const [config, setConfig] = useState(null), [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const id = breaker.breaker_id;
  useEffect(() => {
    let active = true, inFlight = false;
    async function poll() {
      if (inFlight) return; inFlight = true;
      try { const p = await api.getProtectionConfig(id); if (active) { setConfig(p); setDraft(old => old || { ...(p.requested?.settings || p.applied?.settings || {}), trip_delay_ms: p.requested?.settings?.trip_delay_ms ?? p.applied?.settings?.trip_delay_ms ?? 3000 }); } }
      catch (e) { if (active) setError(e.message); } finally { inFlight = false; }
    }
    poll(); const timer = setInterval(poll, 3000); return () => { active = false; clearInterval(timer); };
  }, [id]);
  const canEdit = config?.remote_configuration_supported && circuitState(breaker) !== 'ON';
  const pending = config?.requested && ['PENDING', 'DELIVERED'].includes(config.requested.status);
  function field(key, label, unit, placeholder = 'Not enabled') { return <label>{label}<input type="number" min={key === 'voltage_v_min' ? 0 : key === 'power_w_max' ? 1 : key === 'current_a_max' ? .01 : 80} step="any" value={draft?.[key] ?? ''} onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))} disabled={!canEdit || busy} placeholder={placeholder}/><small>{unit}</small></label>; }
  async function save(e) {
    e.preventDefault(); setBusy(true); setMessage(''); setError('');
    try {
      const settings = {};
      for (const key of ['power_w_max','current_a_max','voltage_v_max','voltage_v_min']) { const v = numberOrNull(draft[key] ?? ''); if (v !== null) settings[key] = v; }
      if (!Object.keys(settings).length) throw new Error('Enable at least one electrical limit.');
      const delay = Number(draft.trip_delay_ms); if (!Number.isFinite(delay) || delay < 0 || delay > 60000) throw new Error('Trip delay must be 0–60 seconds.');
      settings.trip_delay_ms = Math.round(delay);
      const result = await api.saveProtectionConfig(id, settings); setConfig(result); refresh(); setMessage('Limits saved. Waiting for the device to confirm the change.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <section className="bs-card"><div className="bs-card-heading"><div><h2>Protection limits</h2><p>The device switches this circuit off when a limit is exceeded.</p></div><span className={`bs-status ${config?.in_sync ? 'good' : 'neutral'}`}>{config?.in_sync ? 'Applied' : pending ? 'Waiting for device' : config?.requested?.status === 'REJECTED' ? 'Not applied' : 'Device settings'}</span></div>
    {config && !config.remote_configuration_supported ? <p className="bs-empty">This device needs the updated firmware before its trip limits can be changed here.</p> : <form onSubmit={save}><div className="bs-form-grid">{field('power_w_max','Maximum power','Watts (W)')}{field('current_a_max','Maximum current','Amps (A)')}{field('voltage_v_max','Maximum voltage','Volts (V)')}</div><details className="bs-details"><summary>More protection options</summary><div className="bs-form-grid">{field('voltage_v_min','Minimum voltage','Volts (V)')}<label>Trip delay<input type="number" min="0" max="60" step=".1" value={draft ? Number(draft.trip_delay_ms) / 1000 : ''} onChange={e => setDraft(d => ({ ...d, trip_delay_ms: Number(e.target.value) * 1000 }))} disabled={!canEdit || busy}/><small>Seconds · checks use fresh meter readings.</small></label></div></details><div className="bs-action-row"><button className="bs-button primary" disabled={!canEdit || busy}>{busy ? 'Saving…' : 'Save limits'}</button></div>{circuitState(breaker) === 'ON' && <p className="bs-footnote">Switch this circuit off before changing its protection limits.</p>}</form>}
    {config?.requested?.status === 'REJECTED' && <p className="bs-error" role="alert">{config.requested.failure_reason || 'The device did not apply these limits.'}</p>}{message && <p className="bs-success" role="status">{config?.in_sync ? 'The device confirmed your limits.' : message}</p>}{error && <p className="bs-error" role="alert">{error}</p>}
    {config?.applied?.settings && pending && <p className="bs-footnote">Current applied power limit: {config.applied.settings.power_w_max ?? 'not enabled'} W. The previous limits remain active until confirmation.</p>}
  </section>;
}
function RecoverySettings({ breaker }) {
  const { refresh } = useResources();
  const [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [command, setCommand] = useState(null), [error, setError] = useState('');
  const tripped = circuitState(breaker) === 'TRIPPED', ready = breaker.control_status?.control_enabled === true;
  const supported = breaker.capabilities?.remote_fault_reset === true;
  const paused = breaker.control_status?.control_paused === true;
  const waiting = !tripped && !ready && !paused;
  useEffect(() => {
    if (!command?.command_id || !['QUEUED','DELIVERED'].includes(command.status)) return undefined;
    let active = true, inFlight = false;
    async function poll() { if (inFlight) return; inFlight = true; try { const c = await api.getCommandStatus(command.command_id); if (active) { setCommand(c); if (c.status === 'APPLIED') refresh(); else if (['REJECTED','FAILED','EXPIRED','SUPERSEDED'].includes(c.status)) setError(c.failure_reason || 'The device did not apply this request.'); } } catch (e) { if (active) setError(e.message); } finally { inFlight = false; } }
    poll(); const timer = setInterval(poll, 1000); return () => { active = false; clearInterval(timer); };
  }, [command?.command_id, command?.status, refresh]);
  async function recover(e) { e.preventDefault(); setBusy(true); setError(''); try { setCommand(await api.recoverBreaker(breaker.breaker_id, { password, action: tripped ? 'RECOVER' : 'ENABLE', ...(tripped && { fault_event_id: breaker.control_status.fault_event_id }) })); } catch (e) { setError(e.message); } finally { setPassword(''); setBusy(false); } }
  async function pause() { setBusy(true); setError(''); try { setCommand(await api.pauseBreaker(breaker.breaker_id)); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  const pending = command && ['QUEUED','DELIVERED'].includes(command.status);
  return <section className="bs-card"><div className="bs-card-heading"><div><h2>Recovery & controls</h2><p>Restore control securely, wherever you are.</p></div><InterfaceIcon name="lock"/></div><div className={`bs-inline-notice ${tripped ? 'warning' : ''}`}><InterfaceIcon name={tripped ? 'power' : 'check'}/><span>{tripped ? 'Protection is active. Resolve the cause before resetting.' : ready ? 'No fault. Controls are ready.' : breaker.health?.sensor_status !== 'online' ? 'Waiting for the meter to report normally.' : paused ? 'Controls are paused.' : 'Controls will become ready automatically after the device confirms its connection and limits.'}</span></div>
    {!supported ? <p className="bs-footnote">Remote recovery becomes available with the updated device firmware.</p> : waiting ? <p className="bs-footnote">No arming step is needed. Keep the device connected while it checks its meter and settings.</p> : ready && !tripped ? <button className="bs-button" disabled={busy || pending} onClick={pause}>{pending ? 'Waiting for device…' : 'Pause controls'}</button> : <form onSubmit={recover}><label className="bs-field">Current account password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required disabled={busy || pending}/></label><button className="bs-button primary" disabled={busy || pending || !password}>{busy ? 'Checking…' : pending ? 'Waiting for device…' : tripped ? 'Reset fault & enable controls' : 'Enable controls'}</button></form>}
    {command?.status === 'APPLIED' && <p className="bs-success" role="status">{command.action === 'PAUSE' ? 'Controls paused. The circuit stays off.' : 'The device confirmed recovery. The circuit stays off until you turn it on.'}</p>}{error && <p className="bs-error" role="alert">{error}</p>}<p className="bs-footnote">Recovery never switches a circuit on. The device refuses reset while readings remain outside the reset range.</p>
  </section>;
}
function WarningSettings({ breaker }) {
  const { refresh } = useResources();
  const [draft, setDraft] = useState({ ...breaker.thresholds }), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  async function save(e) { e.preventDefault(); setBusy(true); setError(''); setMessage(''); try { const thresholds = {}; for (const key of ['voltage_threshold','current_threshold','power_threshold']) thresholds[key] = numberOrNull(draft[key] ?? ''); await api.updateBreaker(breaker.breaker_id, { thresholds }); refresh(); setMessage('Warning limits saved.'); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  return <section className="bs-card"><h2>Early warnings</h2><p className="bs-muted">Send an alert above these values. Warning limits do not switch the circuit.</p><form onSubmit={save}><div className="bs-form-grid">{[['power_threshold','Power warning','W'],['current_threshold','Current warning','A'],['voltage_threshold','Voltage warning','V']].map(([key,label,unit]) => <label key={key}>{label}<input type="number" min="0" step="any" value={draft[key] ?? ''} placeholder="Not enabled" onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}/><small>{unit}</small></label>)}</div><button className="bs-button" disabled={busy}>{busy ? 'Saving…' : 'Save warning limits'}</button></form>{message && <p className="bs-success" role="status">{message}</p>}{error && <p className="bs-error" role="alert">{error}</p>}</section>;
}
export default function ControlSettingsPage() {
  const { selected } = useResources();
  return <><header className="bs-page-heading"><div><div className="bs-eyebrow">MAKE IT YOURS</div><h1>Settings</h1><p>{selected?.name ? `${selected.name} · ` : ''}Protection, secure controls and notifications.</p></div></header>
    {selected && <div className="bs-settings-grid" key={selected.breaker_id}><CircuitDetails breaker={selected}/><RecoverySettings breaker={selected}/><ProtectionSettings breaker={selected}/><WarningSettings breaker={selected}/></div>}
    <AppearanceSettings/><NotificationSettings/><EquipmentManager/>
  </>;
}
