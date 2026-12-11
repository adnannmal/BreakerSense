import { useEffect, useMemo, useState } from 'react';
import { AppearanceContext } from './AppearanceContext';
const normalize = value => ['light', 'dark', 'system'].includes(value) ? value : 'system';
export default function AppearanceProvider({ children }) {
  const [theme, setTheme] = useState(() => normalize(localStorage.getItem('breakersense-theme')));
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const scheme = theme === 'system' ? systemDark ? 'dark' : 'light' : theme;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = event => setSystemDark(event.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.colorScheme = scheme;
    document.documentElement.style.colorScheme = scheme;
    localStorage.setItem('breakersense-theme', theme);
  }, [theme, scheme]);
  useEffect(() => {
    const sync = event => { if (event.key === 'breakersense-theme') setTheme(normalize(event.newValue)); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const value = useMemo(() => ({ theme, scheme, setTheme }), [theme, scheme]);
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}
