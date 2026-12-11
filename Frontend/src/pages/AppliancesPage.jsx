import { useEffect, useState } from 'react';
import { useResources } from '../context/ResourcesContext';
import { api } from '../api';
import { mlAllowed } from '../utils/systemStatus';
import ApplianceSummary from '../components/ApplianceSummary';
import ApplianceLearningPanel from './ApplianceLearningPanel';
export default function AppliancesPage() {
  const { selected } = useResources();
  const [model, setModel] = useState(null);
  const id = selected?.breaker_id;
  useEffect(() => {
    let active = true;
    api.getMlModelStatus().then(value => { if (active) setModel(value); }).catch(() => { if (active) setModel(null); });
    return () => { active = false; };
  }, [id]);
  return <><header className="bs-page-heading"><div><div className="bs-eyebrow">KNOW WHAT’S CONNECTED</div><h1>Appliances</h1><p>See the likely appliance running on {selected?.name || 'your selected circuit'}.</p></div></header>
    {!selected ? <p className="bs-empty">Choose a circuit to view appliance detection.</p> : !mlAllowed(selected) ? <section className="bs-card bs-empty"><h2>Appliance detection is off</h2><p>This circuit measures a transformer or another combined load. You can change its measurement type in Settings.</p></section> : <><div className="bs-appliances-grid"><ApplianceSummary breaker={selected}/><section className="bs-card"><h2>Your appliance model</h2><div className="bs-inline-notice">{model?.status === 'READY' ? 'Ready to identify appliances' : 'Waiting for a trained model'}</div><p className="bs-muted">The model compares current readings with recorded examples. Unrecognized loads stay “Unknown”.</p>{model?.labels?.length > 0 && <div className="bs-labels">{model.labels.map(label => <span key={label}>{label}</span>)}</div>}<details className="bs-details"><summary>Model details</summary><dl><dt>Version</dt><dd>{model?.model_version || 'Not available'}</dd><dt>Last trained</dt><dd>{model?.trained_at ? new Date(model.trained_at).toLocaleString() : 'Not available'}</dd></dl><p>Match scores describe agreement between similar recordings. They are not probabilities.</p></details></section></div>
    <details className="bs-card bs-learning-details"><summary>Teach BreakerSense an appliance</summary><p>Record examples of a load switching on, then review the recordings.</p><ApplianceLearningPanel breakerId={id} breakerLabel={selected.name}/></details></>}
  </>;
}
