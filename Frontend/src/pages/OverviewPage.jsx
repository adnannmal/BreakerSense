import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useResources } from '../context/ResourcesContext';
import CircuitCard from '../components/CircuitCard';
import EquipmentSetup from '../components/EquipmentSetup';
import ReadingChart from '../components/ReadingChart';
import ApplianceSummary from '../components/ApplianceSummary';
import { InterfaceIcon } from '../components/InterfaceIcon';
import { circuitHref, displayValue, liveValue } from '../utils/circuitView';
export default function OverviewPage() {
  const { hierarchy: h, live, errors, selected } = useResources();
  const [setup, setSetup] = useState(false);
  async function created(result) { await h.refreshPanels({ panelId: result.panel_id, breakerId: result.circuits?.[0]?.breaker_id }); }
  return <><header className="bs-page-heading"><div><div className="bs-eyebrow">YOUR ENERGY, SIMPLIFIED</div><h1>Overview</h1><p>See what’s running. Stay in control.</p></div><button className="bs-button primary" onClick={() => setSetup(true)}><InterfaceIcon name="plus" size={17}/>Add device</button></header>
    {h.panelError && <p className="bs-error" role="alert">{h.panelError}</p>}
    {h.loadingPanels ? <p className="bs-empty">Loading your circuits…</p> : !h.breakers.length ? <section className="bs-card bs-empty"><InterfaceIcon name="device" size={40}/><h2>{h.panels.length ? 'This panel is ready for a device' : 'Welcome to BreakerSense'}</h2><p>Add a device and its circuits to get started.</p><button className="bs-button primary" onClick={() => setSetup(true)}>Set up your device</button></section> : <>
      <div className="bs-section-label"><h2>Your circuits <span>{h.breakers.length}</span></h2><Link className="bs-text-button" to="/settings#equipment">Manage devices <InterfaceIcon name="arrow" size={16}/></Link></div>
      <div className="bs-circuits-grid">{h.breakers.map(b => <CircuitCard key={b.breaker_id} breaker={live[b.breaker_id] || b} error={errors[b.breaker_id]} selected={b.breaker_id === h.selectedBreakerId}/>)}</div>
      {selected && <><div className="bs-section-label"><h2>Live readings <span>{selected.name}</span></h2><span className="bs-live-label"><i/>{selected.latest?.stale === false ? 'Updating live' : 'Waiting for readings'}</span></div><div className="bs-metrics-grid">{[{ key: 'voltage', label: 'Voltage', unit: 'V', digits: 1 }, { key: 'current', label: 'Current', unit: 'A', digits: 2 }, { key: 'power', label: 'Power', unit: 'W', digits: 1 }].map(m => <Link className="bs-metric" key={m.key} to={circuitHref(`/measurements/${m.key}`, selected)}><div><span className="bs-metric-icon"><InterfaceIcon name={m.key}/></span><span>{m.label}</span><InterfaceIcon name="arrow" size={17}/></div><strong>{displayValue(liveValue(selected, m.key), m.digits)}<small>{m.unit}</small></strong><span className="bs-metric-footer">View history</span></Link>)}</div><div className="bs-overview-bottom"><ReadingChart breaker={selected} compact/><ApplianceSummary breaker={selected}/></div></>}
    </>}
    {setup && <EquipmentSetup panels={h.panels} selectedPanelId={h.selectedPanelId} onClose={() => setSetup(false)} onCreated={created}/>}
  </>;
}
