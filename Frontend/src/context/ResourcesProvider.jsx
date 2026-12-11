import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import usePanelHierarchy from '../hooks/usePanelHierarchy';
import { ResourcesContext } from './ResourcesContext';

export default function ResourcesProvider({ children }) {
  const hierarchy = usePanelHierarchy();
  const idsKey = JSON.stringify(hierarchy.breakers.map(b => b.breaker_id));
  const [live, setLive] = useState({ data: {}, errors: {} });
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(v => v + 1), []);
  useEffect(() => {
    const ids = JSON.parse(idsKey);
    if (!ids.length) return undefined;
    let active = true, inFlight = false;
    const abort = new AbortController();
    async function poll() {
      if (inFlight) return; inFlight = true;
      const results = await Promise.allSettled(ids.map(id => api.getBreaker(id, { signal: abort.signal })));
      if (active) setLive(previous => {
        const data = {}, errors = {};
        results.forEach((r, i) => {
          if (r.status === 'fulfilled' && r.value?.breaker_id === ids[i]) data[ids[i]] = r.value;
          else { data[ids[i]] = previous.data[ids[i]]; errors[ids[i]] = r.status === 'rejected' ? r.reason.message : 'Could not confirm this circuit.'; }
        });
        return { data, errors };
      });
      inFlight = false;
    }
    poll(); const timer = setInterval(poll, 3000);
    return () => { active = false; abort.abort(); clearInterval(timer); };
  }, [idsKey, version]);
  const selected = live.data[hierarchy.selectedBreakerId] || hierarchy.selectedBreaker;
  const controllerId = selected?.controller_id;
  const [controllerState, setControllerState] = useState(null);
  useEffect(() => {
    if (!controllerId) return undefined;
    let active = true, inFlight = false;
    async function poll() {
      if (inFlight) return; inFlight = true;
      try { const data = await api.getController(controllerId); if (active) setControllerState({ id: controllerId, data }); }
      catch { if (active) setControllerState({ id: controllerId, data: null }); }
      finally { inFlight = false; }
    }
    poll(); const timer = setInterval(poll, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [controllerId]);
  return <ResourcesContext.Provider value={{ hierarchy, selected, live: live.data, errors: live.errors, refresh,
    controller: controllerState && controllerState.id === controllerId ? controllerState.data : null }}>{children}</ResourcesContext.Provider>;
}
