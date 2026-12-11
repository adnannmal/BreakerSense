import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useResources } from '../context/ResourcesContext';
import { api } from '../api';
import { circuitHref } from '../utils/circuitView';
const faultLabel = code => ({ OVER_POWER: 'Power limit exceeded', OVER_CURRENT: 'Current limit exceeded', OVER_VOLTAGE: 'Voltage too high', UNDER_VOLTAGE: 'Voltage too low', SENSOR_FAILURE: 'Meter unavailable' })[code] || 'Protection activated';
export default function ActivityPage() {
  const { selected } = useResources();
  const [tab, setTab] = useState('alerts');
  const [status, setStatus] = useState('all');
  const [entry, setEntry] = useState(null);
  const [version, setVersion] = useState(0);
  const [actionError, setActionError] = useState('');
  const id = selected?.breaker_id, key = `${id}:${tab}:${status}`;
  useEffect(() => {
    if (!id) return undefined;
    let active = true, inFlight = false;
    async function poll() {
      if (inFlight) return; inFlight = true;
      try {
        const response = tab === 'alerts' ? await api.getAlerts({ breaker_id: id, status, limit: 50 }) : tab === 'commands' ? await api.getBreakerCommands(id, 30) : await api.getBreakerEvents(id);
        const rows = tab === 'alerts' ? response : tab === 'commands' ? response.commands : response.events;
        if (!Array.isArray(rows)) throw new Error('Could not load activity.');
        if (active) setEntry({ key, rows });
      } catch (e) { if (active) setEntry({ key, error: e.message }); }
      finally { inFlight = false; }
    }
    poll(); const timer = setInterval(poll, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [id, tab, status, key, version]);
  const rows = entry?.key === key ? entry.rows : null;
  async function mark(alert, acknowledge) {
    setActionError('');
    try { if (acknowledge) await api.acknowledgeAlert(alert.id); else await api.markAlertRead(alert.id); setVersion(v => v + 1); }
    catch (e) { setActionError(e.message); }
  }
  return <><header className="bs-page-heading"><div><div className="bs-eyebrow">STAY INFORMED</div><h1>Activity</h1><p>Alerts and switching history for {selected?.name || 'your circuit'}.</p></div>{selected && <Link className="bs-button" to={circuitHref('/settings', selected)}>Notification settings</Link>}</header>
    <div className="bs-filterbar"><div className="bs-reading-tabs">{[['alerts','Alerts'],['commands','Switching'],['events','Device events']].map(([value,label]) => <button key={value} className={tab === value ? 'active' : ''} onClick={() => setTab(value)}>{label}</button>)}</div>{tab === 'alerts' && <label>Status<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">All alerts</option><option value="active">Active</option><option value="resolved">Cleared</option></select></label>}</div>
    {actionError && <p className="bs-error" role="alert">{actionError}</p>}
    <section className="bs-card bs-activity-list" id="alerts-history"><h2>{tab === 'alerts' ? 'Circuit alerts' : tab === 'commands' ? 'Switching history' : 'Controller events'}</h2>{entry?.key === key && entry.error && <p className="bs-error" role="alert">{entry.error}</p>}{!rows && !entry?.error && <p className="bs-empty">Loading activity…</p>}{rows?.length === 0 && <p className="bs-empty">No activity to show yet.</p>}{rows?.map((row, i) => {
      const isAlert = tab === 'alerts', isCommand = tab === 'commands';
      const okay = isAlert ? row.resolved : isCommand ? row.status === 'APPLIED' : row.event_type === 'FAULT_RESET' || row.event_type === 'PROTECTION_CONFIG_APPLIED';
      const headline = isAlert ? row.alert_kind === 'FAULT' || row.metric === 'fault' ? faultLabel(row.fault_code) : `${({ power:'Power', current:'Current', voltage:'Voltage', temperature:'Temperature' })[row.metric] || 'Reading'} warning` : isCommand ? ({ ON:'Turn on', OFF:'Turn off', RECOVER:'Reset fault', ENABLE:'Enable controls', PAUSE:'Pause controls' })[row.action] || 'Control request' : ({ FAULT_TRIPPED:'Protection activated', FAULT_RESET:'Fault cleared', PROTECTION_CONFIG_APPLIED:'New limits applied', PROTECTION_CONFIG_REJECTED:'Limit change not applied' })[row.event_type] || 'Device update';
      const stamp = row.occurred_at || row.created_at || row.requested_at || row.received_at;
      return <article className="bs-activity-row" key={row.id || row.command_id || row.event_id || i}><span className={`bs-status ${okay ? 'good' : isAlert ? 'attention' : 'neutral'}`}>{isAlert ? row.resolved ? 'Cleared' : 'Active' : isCommand ? ({APPLIED:'Applied',QUEUED:'Waiting',DELIVERED:'Waiting',REJECTED:'Not applied',FAILED:'Not applied',EXPIRED:'Expired',SUPERSEDED:'Replaced'})[row.status] || row.status : okay ? 'Confirmed' : 'Recorded'}</span><div className="bs-activity-copy"><strong>{headline}</strong><p>{isAlert ? row.message : isCommand ? row.failure_reason || (row.status === 'APPLIED' ? `Device reported ${row.reported_output_state || 'its new state'}.` : 'Waiting for the device to confirm.') : row.reason || ''}</p>{isAlert && <div className="bs-alert-actions">{!row.read_at && <button onClick={() => mark(row, false)}>Mark read</button>}{!row.acknowledged_at && <button onClick={() => mark(row, true)}>Acknowledge</button>}</div>}</div><time dateTime={stamp}>{stamp ? new Date(stamp).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'Time unavailable'}</time></article>;
    })}</section></>;
}
