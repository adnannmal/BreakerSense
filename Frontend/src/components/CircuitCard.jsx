import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { InterfaceIcon } from './InterfaceIcon';
import { useResources } from '../context/ResourcesContext';
import { circuitHref, circuitState, displayValue, liveValue, onUnavailable } from '../utils/circuitView';
export default function CircuitCard({ breaker, error = '', selected = false }) {
  const { hierarchy, refresh } = useResources();
  const [command, setCommand] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');
  const state = circuitState(breaker), on = state === 'ON', tripped = state === 'TRIPPED';
  const pending = command && ['QUEUED', 'DELIVERED'].includes(command.status);
  useEffect(() => {
    if (!command?.command_id || !['QUEUED', 'DELIVERED'].includes(command.status)) return undefined;
    let active = true, inFlight = false;
    async function poll() {
      if (inFlight) return; inFlight = true;
      try {
        const next = await api.getCommandStatus(command.command_id);
        if (active) {
          setCommand(next);
          if (['FAILED', 'REJECTED', 'EXPIRED', 'SUPERSEDED'].includes(next.status)) setActionError(next.failure_reason || 'The request could not be applied. Check the circuit and try again.');
          if (next.status === 'APPLIED') refresh();
        }
      } catch (e) { if (active) setActionError(e.message); }
      finally { inFlight = false; }
    }
    poll(); const timer = setInterval(poll, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [command?.command_id, command?.status, refresh]);
  async function send(action) {
    setSubmitting(true); setActionError('');
    try { setCommand(await api.commandBreaker(breaker.breaker_id, action)); refresh(); }
    catch (e) { setActionError(e.message); }
    finally { setSubmitting(false); }
  }
  const blocked = onUnavailable(breaker, error);
  const pendingOn = pending && command.action === 'ON';
  const action = on || pendingOn ? 'OFF' : 'ON';
  return <article className={`bs-circuit ${on ? 'is-on' : ''} ${tripped ? 'has-fault' : ''} ${selected ? 'is-selected' : ''}`}>
    <div className="bs-circuit-top"><span className="bs-circuit-symbol"><InterfaceIcon name={breaker.capabilities?.measurement_scope === 'transformer_assembly_ac_input' ? 'device' : 'appliances'} size={25}/></span><span className={`bs-status ${tripped ? 'attention' : on ? 'good' : 'neutral'}`}>{pending ? command.action === 'ON' ? 'Switching on…' : 'Switching off…' : tripped ? 'Fault' : state === 'UNKNOWN' ? 'Waiting' : on ? 'On' : 'Off'}</span></div>
    <button className="bs-circuit-title" onClick={() => hierarchy.selectBreaker(breaker.breaker_id)} aria-pressed={selected}>{breaker.name || `Circuit ${breaker.channel_number}`}</button>
    <p className="bs-muted">{tripped ? 'Protection switched this circuit off' : breaker.capabilities?.measurement_scope === 'transformer_assembly_ac_input' ? 'Transformer input' : breaker.controller_name || 'BreakerSense device'}</p>
    <div className="bs-circuit-bottom"><div><strong>{displayValue(liveValue(breaker, 'power'))}</strong><span> W</span></div>{tripped ? <Link className="bs-button danger" to={circuitHref('/settings', breaker)}>Review fault</Link> : <button className={`bs-button ${action === 'ON' ? 'primary' : ''}`} onClick={() => send(action)} disabled={submitting || (pending && !pendingOn) || (action === 'ON' && Boolean(blocked))}>{submitting ? 'Sending…' : action === 'OFF' ? 'Turn off' : 'Turn on'}</button>}</div>
    {(actionError || (!on && blocked && !tripped)) && <p className={`bs-card-note ${actionError ? 'error' : ''}`} role={actionError ? 'alert' : 'status'}>{actionError || blocked}</p>}
  </article>;
}
