import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useResources } from '../context/ResourcesContext';
import { circuitHref, circuitState } from '../utils/circuitView';
import { InterfaceIcon } from './InterfaceIcon';
import EquipmentSetup from './EquipmentSetup';
export default function EquipmentManager() {
  const { hierarchy: h, live } = useResources();
  const [setup, setSetup] = useState(null);
  const devices = new Map();
  for (const b of h.breakers) {
    if (!devices.has(b.controller_id)) devices.set(b.controller_id, { id: b.controller_id, name: b.controller_name || 'BreakerSense device', circuits: [] });
    devices.get(b.controller_id).circuits.push(live[b.breaker_id] || b);
  }
  async function created(result) { await h.refreshPanels({ panelId: result.panel_id, breakerId: result.circuits?.[0]?.breaker_id }); }
  return <section className="bs-card bs-equipment" id="equipment"><div className="bs-card-heading"><div><h2>Devices & circuits</h2><p>{h.selectedPanel?.name || 'Choose or create a panel'} · One device connects up to two circuits.</p></div><button className="bs-button" onClick={() => setSetup({})}><InterfaceIcon name="plus" size={16}/>Add device</button></div>
    {!devices.size && <p className="bs-empty">No devices in this panel yet.</p>}
    {[...devices.values()].map(device => <div className="bs-equipment-device" key={device.id}><div className="bs-device-row"><InterfaceIcon name="device" size={28}/><div><strong>{device.name}</strong><small>{device.circuits.length} of 2 circuits</small></div><span className={`bs-status ${device.circuits.some(c => c.health?.controller_online) ? 'good' : 'neutral'}`}>{device.circuits.some(c => c.health?.controller_online) ? 'Connected' : 'Waiting for device'}</span></div><div className="bs-equipment-circuits">{device.circuits.map(c => <Link key={c.breaker_id} to={circuitHref('/settings', c)}><span>{c.name || `Circuit ${c.channel_number}`}</span><span className={`bs-status ${circuitState(c) === 'TRIPPED' ? 'attention' : 'neutral'}`}>{circuitState(c) === 'TRIPPED' ? 'Fault' : circuitState(c) === 'ON' ? 'On' : circuitState(c) === 'OFF' ? 'Off' : 'Waiting'}</span><InterfaceIcon name="arrow" size={15}/></Link>)}</div>{device.circuits.length < 2 && device.circuits.some(c => c.channel_number === 1) && <button className="bs-text-button" onClick={() => setSetup({ device })}><InterfaceIcon name="plus" size={15}/>Add circuit to this device</button>}</div>)}
    {setup && <EquipmentSetup panels={h.panels} selectedPanelId={h.selectedPanelId} device={setup.device} onClose={() => setSetup(null)} onCreated={created}/>}
  </section>;
}
