import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import EmailNotifications from './EmailNotifications';
export default function NotificationSettings() {
  const [preferences, setPreferences] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null), [previewKind, setPreviewKind] = useState('fault');
  const [showPreview, setShowPreview] = useState(false);
  const modal = useRef(null);
  useEffect(() => { let active = true; api.getNotificationPreferences().then(p => { if (active) setPreferences(p); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  useEffect(() => { if (!showPreview) return undefined; const dialog = modal.current; dialog.showModal(); return () => dialog.close(); }, [showPreview]);
  useEffect(() => {
    if (!showPreview) return undefined;
    let active = true;
    api.getEmailPreview(previewKind).then(p => { if (active) setPreview({ kind: previewKind, ...p }); }).catch(e => { if (active) setPreview({ kind: previewKind, error: e.message }); });
    return () => { active = false; };
  }, [showPreview, previewKind]);
  async function toggle(value) { setBusy(true); setError(''); try { const p = await api.updateNotificationPreferences({ in_app_enabled: value }); setPreferences(p); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  return <section className="bs-card bs-notifications" id="notifications"><div className="bs-card-heading"><div><h2>Notifications</h2><p>Choose how BreakerSense keeps you informed.</p></div><button className="bs-button" onClick={() => setShowPreview(true)}>Preview emails</button></div>{error && <p className="bs-error" role="alert">{error}</p>}<label className="bs-check"><input type="checkbox" checked={preferences?.in_app_enabled ?? true} disabled={!preferences || busy} onChange={e => toggle(e.target.checked)}/>In-app notifications</label><EmailNotifications/>
    {showPreview && <dialog ref={modal} className="bs-modal bs-dialog bs-email-preview" onCancel={() => setShowPreview(false)}><div className="bs-card-heading"><div><span className="bs-eyebrow">DESIGN PREVIEW</span><h2>Email notifications</h2><p>Example content · No email is sent.</p></div><button className="bs-button subtle" aria-label="Close email preview" onClick={() => setShowPreview(false)}>×</button></div><div className="bs-reading-tabs">{[['fault','Fault alert'],['recovery','Recovery'],['warning','Warning'],['verification','Verification']].map(([kind,label]) => <button className={previewKind === kind ? 'active' : ''} key={kind} onClick={() => setPreviewKind(kind)}>{label}</button>)}</div>{preview?.kind !== previewKind ? <p className="bs-empty">Loading preview…</p> : preview?.error ? <p className="bs-error">{preview.error}</p> : <iframe title="Email design preview" sandbox="" srcDoc={preview?.html || ''}/>}</dialog>}
  </section>;
}
