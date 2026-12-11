import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { InterfaceIcon } from './InterfaceIcon';
import { circuitHref } from '../utils/circuitView';
import { applianceView } from '../utils/applianceView';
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
      try { const guess = await api.getMlCurrentGuess(id); if (active && guess.breaker_id === id) setEntry({ id, guess, failed: false }); }
      catch { if (active) setEntry({ id, guess: null, failed: true }); }
      finally { busy = false; }
    }
    poll(); const timer = setInterval(poll, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [id, allowed]);
  const current = entry?.id === id ? entry : null;
  const view = applianceView({ breaker, response: current?.guess, failed: current?.failed, now });
  return <section className="bs-card bs-appliance-summary"><span className="bs-eyebrow">APPLIANCE DETECTION</span><div className="bs-appliance-graphic"><InterfaceIcon name={allowed ? 'appliances' : 'device'} size={49}/></div><div role="status" aria-live="polite"><h2>{view.title}</h2><p>{view.description}</p></div>{breaker && allowed && <Link className="bs-text-button" to={circuitHref('/appliances', breaker)}>View appliance details <InterfaceIcon name="arrow" size={16}/></Link>}</section>;
}
