import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { InterfaceIcon } from './InterfaceIcon';
import { circuitHref, circuitState, liveValue } from '../utils/circuitView';
import { mlAllowed } from '../utils/systemStatus';
export default function ApplianceSummary({ breaker }) {
  const [entry, setEntry] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const id = breaker?.breaker_id, allowed = mlAllowed(breaker);
  useEffect(() => {
    if (!id || !allowed) return undefined;
    let active = true, busy = false;
    async function poll() {
      if (busy) return; busy = true;
      try { const guess = await api.getMlCurrentGuess(id); if (active && guess.breaker_id === id) setEntry({ id, guess }); }
      catch { if (active) setEntry({ id, guess: null }); }
      finally { busy = false; }
    }
    poll(); const timer = setInterval(poll, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [id, allowed]);
  const guess = entry && entry.id === id ? entry.guess : null;
  const power = liveValue(breaker, 'power');
  const noLoad = power !== null && power < 3;
  const recent = guess?.predicted_at && now - Date.parse(guess.predicted_at) < 30000;
  const sameLoad = power !== null && guess?.power_w != null && Math.abs(power - Number(guess.power_w)) <= Math.max(5, .25 * Math.max(power, Number(guess.power_w)));
  const identified = circuitState(breaker) === 'ON' && !noLoad && sameLoad && recent && guess.status === 'OK' && !guess.is_unknown && guess.appliance_label;
  const title = !allowed ? 'Transformer circuit' : power === null ? 'Waiting for readings' : noLoad ? 'No active load' : identified ? guess.appliance_label : recent && sameLoad && guess?.is_unknown ? 'Unknown appliance' : 'Waiting for readings';
  return <section className="bs-card bs-appliance-summary"><span className="bs-eyebrow">APPLIANCE DETECTION</span><div className="bs-appliance-graphic"><InterfaceIcon name={allowed ? 'appliances' : 'device'} size={49}/></div><h2>{title}</h2><p>{!allowed ? 'Identification is off for transformer input.' : identified ? `Detected on ${breaker.name || 'this circuit'}` : 'Updates as fresh readings arrive.'}</p>{breaker && allowed && <Link className="bs-text-button" to={circuitHref('/appliances', breaker)}>View appliance details <InterfaceIcon name="arrow" size={16}/></Link>}</section>;
}
