import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { InterfaceIcon } from './InterfaceIcon';

const cpp = value => String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\r', '\\r').replaceAll('\n', '\\n');
export default function EquipmentSetup({ panels, selectedPanelId, device = null, onClose, onCreated }) {
  const modal = useRef(null);
  const [panel, setPanel] = useState(selectedPanelId || 'new');
  const [panelName, setPanelName] = useState('');
  const [deviceName, setDeviceName] = useState('BreakerSense device');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [two, setTwo] = useState(false);
  const [scope1, setScope1] = useState('appliance_outlet');
  const [scope2, setScope2] = useState('appliance_outlet');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [ssid, setSsid] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [downloaded, setDownloaded] = useState(false);
  useEffect(() => { const dialog = modal.current; dialog.showModal(); return () => dialog.close(); }, []);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (device) {
        const added = await api.addEquipmentCircuit(device.id, { name: first, measurement_scope: scope1 });
        await onCreated({ panel_id: selectedPanelId, circuits: [added] }); onClose();
      } else {
        const added = await api.setupEquipment({ ...(panel === 'new' ? { panel_name: panelName } : { panel_id: panel }),
          device_name: deviceName, circuits: [{ name: first, measurement_scope: scope1 }, ...(two ? [{ name: second, measurement_scope: scope2 }] : [])] });
        setResult(added); await onCreated(added);
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function download() {
    const text = ['#pragma once', `#define DEVICE_ID "${cpp(result.device_id)}"`, `#define DEVICE_API_KEY "${cpp(result.api_key)}"`,
      `#define WIFI_SSID "${cpp(ssid || 'your-wifi-name')}"`, `#define WIFI_PASSWORD "${cpp(wifiPassword || 'your-wifi-password')}"`,
      '#define WIFI_BACKUP_SSID ""', '#define WIFI_BACKUP_PASSWORD ""', ''].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = 'secrets.h'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); setDownloaded(true);
  }
  const scope = (value, change) => <label className="bs-field">Connected load<select value={value} onChange={e => change(e.target.value)}><option value="appliance_outlet">Appliance</option><option value="transformer_assembly_ac_input">Transformer / Lionel</option><option value="whole_circuit">Whole circuit</option><option value="bench_test_load">Test load</option></select></label>;
  return <dialog ref={modal} className="bs-modal bs-dialog" onCancel={e => { if (busy || (result && !downloaded)) e.preventDefault(); else onClose(); }} aria-labelledby="equipment-title">
    <div className="bs-card-heading"><div><span className="bs-eyebrow">SIMPLE SETUP</span><h2 id="equipment-title">{result ? 'Your device is added' : device ? 'Add a circuit' : 'Add a BreakerSense device'}</h2></div>{!busy && !result && <button className="bs-button subtle" onClick={onClose} aria-label="Close setup">×</button>}</div>
    {error && <p className="bs-error" role="alert">{error}</p>}
    {result ? <><div className="bs-inline-notice"><InterfaceIcon name="check"/>{result.panel_name} → {result.device_name}</div><p>Save the connection file to pair your ESP32 with this device. The private key is shown only during setup.</p>
      <div className="bs-form-grid"><label>Wi-Fi name<input value={ssid} onChange={e => setSsid(e.target.value)} autoComplete="off"/></label><label>Wi-Fi password<input type="password" value={wifiPassword} onChange={e => setWifiPassword(e.target.value)} autoComplete="new-password"/></label></div>
      <p className="bs-footnote">Wi-Fi details stay in this browser and the downloaded file. Keep the connection file private.</p><div className="bs-action-row"><button className="bs-button primary" onClick={download}>Download connection file</button><button className="bs-button" disabled={!downloaded} onClick={onClose}>Done</button></div>
      <details className="bs-details"><summary>Where does the file go?</summary><p>Use it as <code>Firmware/include/secrets.h</code> when programming this device. This pairs its two physical meter/output channels with the circuits you added.</p></details>
    </> : <form onSubmit={submit}>
      {device ? <div className="bs-inline-notice">{device.name} · Physical channel 2</div> : <><label className="bs-field">Panel<select value={panel} onChange={e => setPanel(e.target.value)} required><option value="new">Create a new panel</option>{panels.map(p => <option key={p.panel_id} value={p.panel_id}>{p.name}</option>)}</select></label>{panel === 'new' && <label className="bs-field">Panel name<input required value={panelName} onChange={e => setPanelName(e.target.value)} maxLength={100} placeholder="e.g. Demo Panel"/></label>}<label className="bs-field">Device name<input required value={deviceName} onChange={e => setDeviceName(e.target.value)} maxLength={60} placeholder="e.g. Main device"/></label></>}
      <label className="bs-field">{device ? 'Circuit name' : 'Circuit 1 name'}<input value={first} onChange={e => setFirst(e.target.value)} required maxLength={32} placeholder="e.g. Lighting"/></label>{scope(scope1, setScope1)}
      {!device && <label className="bs-check"><input type="checkbox" checked={two} onChange={e => setTwo(e.target.checked)}/>Add the second circuit now</label>}
      {two && <><label className="bs-field">Circuit 2 name<input value={second} onChange={e => setSecond(e.target.value)} required maxLength={32} placeholder="e.g. Outlets"/></label>{scope(scope2, setScope2)}</>}
      <div className="bs-action-row"><button className="bs-button primary" disabled={busy}>{busy ? 'Adding…' : device ? 'Add circuit' : 'Add device & circuits'}</button><button className="bs-button" type="button" disabled={busy} onClick={onClose}>Cancel</button></div>
    </form>}
  </dialog>;
}
