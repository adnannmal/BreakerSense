import { useAppearance } from '../context/AppearanceContext';
export function ThemeToggle() {
  const { scheme, setTheme } = useAppearance();
  return <button className="bs-theme-toggle" onClick={() => setTheme(scheme === 'dark' ? 'light' : 'dark')} aria-label={`Switch to ${scheme === 'dark' ? 'light' : 'dark'} mode`} title={`Switch to ${scheme === 'dark' ? 'light' : 'dark'} mode`}>
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">{scheme === 'dark' ? <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></> : <path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>}</svg>
  </button>;
}
export default function ThemePicker() {
  const { theme, setTheme } = useAppearance();
  return <label>Appearance<select aria-label="Color theme" value={theme} onChange={event => setTheme(event.target.value)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>;
}
export function AppearanceSettings() {
  return <section className="bs-card bs-appearance"><div><h2>Appearance</h2><p>Choose light, dark, or follow your device. Your choice is saved in this browser.</p></div><ThemePicker/></section>;
}
