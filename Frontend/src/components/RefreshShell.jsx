import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { InterfaceIcon } from './InterfaceIcon';
import { AlertsCenterProvider, NotificationBell } from '../pages/AlertsCenter';
import ResourcesProvider from '../context/ResourcesProvider';
import { useResources } from '../context/ResourcesContext';
import ResourcePicker from './ResourcePicker';
import { batteryStatus } from '../utils/batteryStatus';
import { circuitHref } from '../utils/circuitView';
import ThemePicker, { ThemeToggle } from './ThemePicker';
import '../styles/refresh.css';
import '../styles/application.css';

function Shell({ children }) {
  const { hierarchy: h, selected, controller } = useResources();
  const location = useLocation(), navigate = useNavigate();
  const expired = useRef(false);
  useEffect(() => {
    const end = () => { if (expired.current) return; expired.current = true; sessionStorage.removeItem('token'); sessionStorage.removeItem('email'); navigate('/', { replace: true, state: { sessionExpired: true } }); };
    window.addEventListener('breakersense:session-expired', end);
    return () => window.removeEventListener('breakersense:session-expired', end);
  }, [navigate]);
  const battery = batteryStatus(controller?.battery);
  const path = p => selected ? circuitHref(p, selected) : p;
  const nav = [['/success', 'Overview', 'overview'], ['/measurements', 'Measurements', 'measurements'], ['/appliances', 'Appliances', 'appliances'], ['/activity', 'Activity', 'activity'], ['/settings', 'Settings', 'settings']];
  return <div className="bs-app"><aside className="bs-sidebar"><Link to={path('/success')} className="bs-brand"><img src="/brand/breakersense-logo.png" alt=""/><span>BreakerSense</span></Link><div className="bs-workspace">YOUR WORKSPACE</div><nav aria-label="Main navigation">{nav.map(([p, label, icon]) => <Link key={p} to={path(p)} aria-current={location.pathname === p || location.pathname.startsWith(p + '/') ? 'page' : undefined}><InterfaceIcon name={icon}/><span>{label}</span></Link>)}<Link className="bs-mobile-account" to={path('/account')}>My account</Link></nav><div className="bs-theme-picker"><ThemePicker/></div><Link to={path('/account')} className="bs-sidebar-bottom"><div className="bs-avatar">{(sessionStorage.getItem('email') || 'A')[0].toUpperCase()}</div><div><strong>My account</strong><small>Personal workspace</small></div></Link></aside>
    <div className="bs-workarea"><div className="bs-topbar"><ResourcePicker/><div className="bs-topbar-right"><ThemeToggle/><NotificationBell selectedBreakerId={h.selectedBreakerId}/><span className={`bs-status ${selected?.health?.controller_online ? 'good' : 'neutral'}`} role="status"><i/>{selected?.health?.controller_online ? 'Connected' : selected?.health?.controller_last_seen_at ? 'Offline' : 'Waiting for device'}</span><span className="bs-battery" title={battery.detail}>Battery {battery.available ? battery.label : '—'}</span></div></div>
      <main className="bs-main">{children}<footer className="bs-page-footer">BreakerSense<span>Energy insight. Confident control.</span></footer></main></div></div>;
}
export default function RefreshShell({ children }) { return <ResourcesProvider><AlertsCenterProvider><Shell>{children}</Shell></AlertsCenterProvider></ResourcesProvider>; }
