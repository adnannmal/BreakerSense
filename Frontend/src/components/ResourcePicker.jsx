import { useResources } from '../context/ResourcesContext';
export default function ResourcePicker() {
  const { hierarchy: h } = useResources();
  return <div className="bs-resource-picker"><label><span className="bs-sr-only">Panel</span><select aria-label="Select panel" value={h.selectedPanelId || ''} onChange={e => h.selectPanel(e.target.value)} disabled={h.loadingPanels}>
    <option value="" disabled>Select a panel</option>{h.panels.map(p => <option key={p.panel_id} value={p.panel_id}>{p.name}</option>)}</select></label><span className="bs-slash">/</span>
    <label><span className="bs-sr-only">Circuit</span><select aria-label="Select circuit" value={h.selectedBreakerId} onChange={e => h.selectBreaker(e.target.value)} disabled={!h.breakers.length}>
      <option value="" disabled>Select a circuit</option>{h.breakers.map(b => <option key={b.breaker_id} value={b.breaker_id}>{b.name || `Circuit ${b.channel_number}`}</option>)}</select></label></div>;
}
