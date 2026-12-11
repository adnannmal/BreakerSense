export function InterfaceIcon({ name, size = 20 }) {
  const paths = {
    overview: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    measurements: <><path d="M4 4v16h16"/><path d="m7 14 4-5 4 3 5-7"/></>,
    appliances: <><path d="M9 18h6M10 21h4M8 14a6 6 0 1 1 8 0l-1 2H9z"/></>,
    activity: <><path d="m3 12 4 0 3-8 4 16 3-8h4"/></>,
    settings: <><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></>,
    device: <><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M9 6h6M9 18h6m-3-9-2 4h4l-2 3"/></>,
    arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>,
    voltage: <path d="m13 2-8 12h6l-1 8 9-13h-6z"/>,
    current: <><path d="M3 12h18M8 7l-5 5 5 5m8-10 5 5-5 5"/></>,
    power: <><path d="M12 2v9"/><path d="M6 5a9 9 0 1 0 12 0"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    check: <path d="m5 12 4 4L19 6"/>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.device}</svg>;
}

