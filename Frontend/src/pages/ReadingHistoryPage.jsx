import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useResources } from '../context/ResourcesContext';
import { circuitHref } from '../utils/circuitView';
import ReadingChart from '../components/ReadingChart';
export default function ReadingHistoryPage() {
  const { metric } = useParams();
  const { selected } = useResources();
  const [hours, setHours] = useState(1);
  const specific = ['voltage', 'current', 'power'].includes(metric) ? metric : '';
  const label = specific ? specific[0].toUpperCase() + specific.slice(1) : 'Measurements';
  return <><header className="bs-page-heading"><div><div className="bs-eyebrow">UNDERSTAND YOUR ENERGY</div><h1>{specific ? `${label} history` : label}</h1><p>{selected?.name || 'Choose a circuit'} · View readings and trends over time.</p></div><label className="bs-range-picker">Time range<select value={hours} onChange={e => setHours(Number(e.target.value))}><option value={1}>Last hour</option><option value={6}>Last 6 hours</option><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option></select></label></header>
    {selected ? <><div className="bs-reading-tabs"><Link className={!specific ? 'active' : ''} to={circuitHref('/measurements', selected)}>All readings</Link>{['voltage', 'current', 'power'].map(key => <Link key={key} className={specific === key ? 'active' : ''} to={circuitHref(`/measurements/${key}`, selected)}>{key[0].toUpperCase() + key.slice(1)}</Link>)}</div><div className="bs-measurement-grid">{(specific ? [specific] : ['voltage', 'current', 'power']).map(key => <ReadingChart key={key} breaker={selected} metric={key} hours={hours} detail={Boolean(specific)}/>)}</div></> : <p className="bs-empty">Choose a panel and circuit to view measurements.</p>}
  </>;
}
