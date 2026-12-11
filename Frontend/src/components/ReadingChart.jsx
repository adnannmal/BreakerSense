import { readingSeries } from '../utils/readingSeries';
import { useAppearance } from '../context/AppearanceContext';
import { useEffect, useState } from 'react';
import { CategoryScale, Chart as ChartJS, LinearScale, LineElement, PointElement, Tooltip } from 'chart.js';
import { Line } from 'react-chartjs-2';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { circuitHref, displayValue, liveValue } from '../utils/circuitView';
ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip);
const METRICS = { voltage: { label: 'Voltage', unit: 'V', digits: 1 }, current: { label: 'Current', unit: 'A', digits: 2 }, power: { label: 'Power', unit: 'W', digits: 1 } };
export default function ReadingChart({ breaker, metric = 'power', hours = 1, compact = false, detail = false }) {
  const [state, setState] = useState(null);
  const { scheme } = useAppearance();
  const id = breaker?.breaker_id;
  const config = METRICS[metric];
  useEffect(() => {
    if (!id || !config) return undefined;
    let active = true, inFlight = false;
    async function poll() {
      if (inFlight) return; inFlight = true;
      try {
        const end = new Date(), from = new Date(end.getTime() - hours * 3600000);
        const data = await api.getMeasurements(id, metric, from.toISOString(), end.toISOString());
        if (data.breaker_id !== id || data.metric !== metric || !Array.isArray(data.points)) throw new Error('Could not confirm chart readings.');
        if (active) setState({ key: `${id}:${metric}:${hours}`, data });
      } catch (e) { if (active) setState({ key: `${id}:${metric}:${hours}`, error: e.message }); }
      finally { inFlight = false; }
    }
    poll(); const timer = setInterval(poll, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [id, metric, hours, config]);
  if (!config) return null;
  const active = state?.key === `${id}:${metric}:${hours}` ? state : null;
  const points = active?.data?.points || [];
  const series = readingSeries(points);
  const stats = series.stats;
  const data = { labels: points.map(p => new Date(p.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })), datasets: [{ data: series.values, borderColor: scheme === 'dark' ? '#69cdb8' : '#159889', borderWidth: 2, pointRadius: series.radii, pointHitRadius: 12, tension: .2, spanGaps: false }] };
  const options = { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${displayValue(c.parsed.y, config.digits)} ${config.unit}` } } }, interaction: { intersect: false, mode: 'index' }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 5, maxRotation: 0, color: scheme === 'dark' ? '#a3b9c7' : '#6b7c87', font: { size: 10 } }, border: { display: false } }, y: { beginAtZero: metric !== 'voltage', grid: { color: scheme === 'dark' ? '#2c4351' : '#e6edef' }, ticks: { maxTicksLimit: 5, color: scheme === 'dark' ? '#a3b9c7' : '#6b7c87', font: { size: 10 }, callback: value => `${value} ${config.unit}` }, border: { display: false } } } };
  return <section className={`bs-card bs-reading-chart ${compact ? 'compact' : ''}`} aria-label={`${config.label} history`}><div className="bs-card-heading"><div><h2>{!detail && breaker ? <Link to={circuitHref(`/measurements/${metric}`, breaker)}>{compact ? 'Power over time' : config.label}</Link> : `${config.label} over time`}</h2><p>{breaker?.name || 'Circuit'} · Last {hours === 1 ? 'hour' : `${hours} hours`}</p></div><strong className="bs-chart-value">{displayValue(liveValue(breaker, metric), config.digits)} <small>{config.unit}</small></strong></div>
    <div className="bs-chart-canvas">{active?.error ? <p className="bs-empty" role="alert">{active.error}</p> : !active ? <p className="bs-empty">Loading readings…</p> : !series.count ? <p className="bs-empty">No readings in this time range yet.</p> : <Line data={data} options={options} role="img" aria-label={`${config.label} in ${config.unit} over the last ${hours} hours`}/>}</div>
    {detail && <div className="bs-chart-stats">{['Average', 'Lowest plotted', 'Highest plotted'].map((label, i) => <div key={label}><span>{label}</span><strong>{displayValue(stats[i], config.digits)} <small>{config.unit}</small></strong></div>)}</div>}
  </section>;
}
