import { useEffect, useState } from "react";
import {
  CategoryScale,
  Chart as ChartJS,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import { Line } from "react-chartjs-2";
import { api } from "../api";
import { estimateEnergyKwh } from "../utils/energyEstimate";
import {
  getLiveMeasurementValue,
  isSensorFaulted,
} from "../utils/breakerTelemetry";
import {
  localDateTimeValue,
  parseCustomMeasurementRange,
} from "../utils/measurementRange";
import "./MeasurementsPanel.css";

ChartJS.register(CategoryScale, LinearScale, LineElement, PointElement, Tooltip);

const RANGE_PRESETS = [
  { value: "1h", label: "Last hour", milliseconds: 60 * 60 * 1000 },
  { value: "6h", label: "Last 6 hours", milliseconds: 6 * 60 * 60 * 1000 },
  { value: "24h", label: "Last 24 hours", milliseconds: 24 * 60 * 60 * 1000 },
  { value: "7d", label: "Last 7 days", milliseconds: 7 * 24 * 60 * 60 * 1000 },
];

const METRICS = {
  voltage: { label: "Voltage", unit: "V", digits: 1 },
  current: { label: "Current", unit: "A", digits: 2 },
  power: { label: "Real power", unit: "W", digits: 1 },
  frequency: { label: "Frequency", unit: "Hz", digits: 2 },
  power_factor: { label: "Power factor", unit: "", digits: 3 },
  energy_kwh: { label: "Metered energy", unit: "kWh", digits: 4, energy: true },
};

function formatNumber(value, digits) {
  if (value === null || value === undefined || value === "") return "--";
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(digits) : "--";
}

function numericValue(value) {
  if (
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    (typeof value === "string" && !value.trim())
  ) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatDateTime(value) {
  if (!value) return "Unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unavailable" : date.toLocaleString();
}

function formatChartTime(value, rangeMilliseconds) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return rangeMilliseconds >= 24 * 60 * 60 * 1000
    ? date.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function validateSeries(series, breakerId, metric) {
  const config = METRICS[metric];
  if (
    series?.breaker_id !== breakerId ||
    series.metric !== metric ||
    series.unit !== config.unit ||
    !Array.isArray(series.points) ||
    !Number.isFinite(Number(series.bucket_seconds)) ||
    Number(series.bucket_seconds) <= 0
  ) {
    throw new Error("Unexpected measurement data returned by the backend.");
  }
}

function getStatistics(points, isEnergy, digits, unit) {
  const sampledPoints = points
    .map((point) => ({
      value: numericValue(point.value),
      samples: Number(point.samples),
    }))
    .filter(
      (point) =>
        point.value !== null &&
        Number.isFinite(point.samples) &&
        point.samples > 0
    );
  const bucketCount = sampledPoints.length;
  const sampleCount = sampledPoints.reduce(
    (total, point) => total + point.samples,
    0
  );
  const coverage =
    points.length === 0 ? 0 : (bucketCount / points.length) * 100;

  if (!bucketCount) {
    return {
      bucketCount,
      sampleCount,
      coverage,
      average: "--",
      minimum: "--",
      maximum: "--",
      total: "--",
    };
  }

  if (isEnergy) {
    const total = sampledPoints.reduce(
      (sum, point) => sum + point.value,
      0
    );
    return {
      bucketCount,
      sampleCount,
      coverage,
      average: "--",
      minimum: "--",
      maximum: "--",
      total: `${formatNumber(total, digits)} ${unit}`,
    };
  }

  const weightedTotal = sampledPoints.reduce(
    (sum, point) => sum + point.value * point.samples,
    0
  );
  const values = sampledPoints.map((point) => point.value);
  return {
    bucketCount,
    sampleCount,
    coverage,
    average: `${formatNumber(weightedTotal / sampleCount, digits)}${unit ? ` ${unit}` : ""}`,
    minimum: `${formatNumber(Math.min(...values), digits)}${unit ? ` ${unit}` : ""}`,
    maximum: `${formatNumber(Math.max(...values), digits)}${unit ? ` ${unit}` : ""}`,
    total: "--",
  };
}

function localRange(from, to) {
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    durationMs: to.getTime() - from.getTime(),
  };
}

function MeasurementsPanel({ breakerId, breaker }) {
  const [metric, setMetric] = useState("current");
  const [rangePreset, setRangePreset] = useState("6h");
  const [customFrom, setCustomFrom] = useState(() => {
    const to = new Date();
    return localDateTimeValue(new Date(to.getTime() - 6 * 60 * 60 * 1000));
  });
  const [customTo, setCustomTo] = useState(() => localDateTimeValue(new Date()));
  const [appliedCustomRange, setAppliedCustomRange] = useState(null);
  const [rangeError, setRangeError] = useState("");
  const [measurementState, setMeasurementState] = useState(null);
  const [electricityRate, setElectricityRate] = useState("");

  const customRangeNeedsApply = rangePreset === "custom" && !appliedCustomRange;
  const rangeKey =
    rangePreset === "custom"
      ? appliedCustomRange
        ? `${appliedCustomRange.from}:${appliedCustomRange.to}`
        : "custom-unapplied"
      : rangePreset;
  const requestKey = `${breakerId}:${metric}:${rangeKey}`;
  const activeState =
    measurementState?.key === requestKey ? measurementState : null;
  const series = activeState?.series || null;
  const powerSeries = activeState?.powerSeries || null;
  const powerError = activeState?.powerError || "";
  const metricConfig = METRICS[metric];
  const points = series?.points || [];
  const stats = getStatistics(
    points,
    Boolean(metricConfig.energy),
    metricConfig.digits,
    metricConfig.unit
  );
  const energyEstimateKwh = estimateEnergyKwh(powerSeries);
  const powerPoints = powerSeries?.points || [];
  const powerSampledBuckets = powerPoints.filter(
    (point) =>
      numericValue(point.value) !== null && Number(point.samples) > 0
  ).length;
  const powerCoverage =
    powerPoints.length === 0
      ? "--"
      : `${powerSampledBuckets}/${powerPoints.length} buckets (${formatNumber(
          (powerSampledBuckets / powerPoints.length) * 100,
          1
        )}%)`;
  const ratePerKwh = electricityRate === "" ? null : Number(electricityRate);
  const estimatedCost =
    energyEstimateKwh !== null &&
    ratePerKwh !== null &&
    Number.isFinite(ratePerKwh) &&
    ratePerKwh >= 0
      ? energyEstimateKwh * ratePerKwh
      : null;
  const liveValue = getLiveMeasurementValue(breaker, metric);
  const meterFaulted = isSensorFaulted(breaker?.health?.sensor_status);
  const sensorHealthVerified =
    breaker?.health?.sensor_status?.toLowerCase() === "online";
  const chartRangeMs = series
    ? new Date(series.to).getTime() - new Date(series.from).getTime()
    : RANGE_PRESETS.find((range) => range.value === rangePreset)?.milliseconds ||
      appliedCustomRange?.durationMs ||
      0;
  useEffect(() => {
    if (!breakerId || customRangeNeedsApply) return undefined;

    let active = true;
    let inFlight = false;
    const activeRange =
      rangePreset === "custom" ? appliedCustomRange : null;
    const presetDuration =
      RANGE_PRESETS.find((range) => range.value === rangePreset)?.milliseconds;

    async function loadMeasurements() {
      if (inFlight) return;
      inFlight = true;
      const to = new Date();
      const range = activeRange
        ? { from: activeRange.from, to: activeRange.to }
        : localRange(new Date(to.getTime() - presetDuration), to);
      const metricRequest = api.getMeasurements(
        breakerId,
        metric,
        range.from,
        range.to
      );
      const powerRequest = metric === "power"
        ? metricRequest
        : api.getMeasurements(breakerId, "power", range.from, range.to);

      try {
        const [metricResult, powerResult] = await Promise.allSettled([
          metricRequest,
          powerRequest,
        ]);
        if (metricResult.status === "rejected") throw metricResult.reason;
        const metricSeries = metricResult.value;
        validateSeries(metricSeries, breakerId, metric);
        let powerPowerSeries = null;
        let powerError = "";
        if (metric === "power") {
          powerPowerSeries = metricSeries;
        } else if (powerResult.status === "fulfilled") {
          try {
            validateSeries(powerResult.value, breakerId, "power");
            powerPowerSeries = powerResult.value;
          } catch (error) {
            powerError = error.message;
          }
        } else {
          powerError =
            powerResult.reason?.message ||
            "Could not load sampled-power data for the energy estimate.";
        }
        if (!active) return;
        setMeasurementState({
          key: requestKey,
          series: metricSeries,
          powerSeries: powerPowerSeries,
          powerError,
          error: "",
          refreshedAt: new Date().toISOString(),
        });
      } catch (error) {
        if (active) {
          setMeasurementState((current) =>
            current?.key === requestKey
              ? { ...current, error: error.message }
              : {
                  key: requestKey,
                  series: null,
                  powerSeries: null,
                  powerError: "",
                  error: error.message,
                  refreshedAt: null,
                }
          );
        }
      } finally {
        inFlight = false;
      }
    }

    loadMeasurements();
    const interval = setInterval(loadMeasurements, 30000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [
    appliedCustomRange,
    breakerId,
    customRangeNeedsApply,
    metric,
    rangePreset,
    requestKey,
  ]);

  function applyCustomRange(event) {
    event.preventDefault();
    try {
      const range = parseCustomMeasurementRange(customFrom, customTo);
      setAppliedCustomRange(range);
      setRangeError("");
    } catch (error) {
      setRangeError(error.message);
    }
  }

  const chartStyles = getComputedStyle(document.documentElement);
  const chartColor = (token) => chartStyles.getPropertyValue(token).trim();
  const chartData = {
    labels: points.map((point) => formatChartTime(point.t, chartRangeMs)),
    datasets: [
      {
        label: `${metricConfig.label}${metricConfig.unit ? ` (${metricConfig.unit})` : ""}`,
        data: points.map((point) => numericValue(point.value)),
        borderColor: chartColor("--chart-line"),
        backgroundColor: chartColor("--chart-fill"),
        fill: false,
        tension: 0,
        spanGaps: false,
        pointRadius: 2,
        pointHoverRadius: 4,
        pointBackgroundColor: chartColor("--chart-line"),
      },
    ],
  };
  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { displayColors: false },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: chartColor("--chart-tick"),
          maxTicksLimit: 8,
        },
      },
      y: {
        border: { display: false },
        grid: {
          color: chartColor("--chart-grid"),
        },
        ticks: {
          color: chartColor("--chart-tick"),
        },
        title: {
          display: true,
          text: metricConfig.unit || "Power factor",
          color: chartColor("--chart-tick"),
        },
      },
    },
  };
  const rangeLabel =
    rangePreset === "custom"
      ? series
        ? `${formatDateTime(series.from)} – ${formatDateTime(series.to)}`
        : "Custom range"
      : RANGE_PRESETS.find((range) => range.value === rangePreset)?.label;
  const hasData = points.some((point) => numericValue(point.value) !== null);
  const lastRefresh = activeState?.refreshedAt;
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";

  return (
    <section className="measurements-panel" aria-labelledby="measurements-heading">
      <div className="measurements-heading">
        <div>
          <p className="measurements-eyebrow">BREAKER TELEMETRY</p>
          <h2 id="measurements-heading">Measurements</h2>
          <p className="measurements-muted">
            {breaker?.name ||
              (breaker?.channel_number
                ? `Channel ${breaker.channel_number}`
                : breakerId || "Select a breaker")}
            {breaker?.channel_number
              ? ` · channel ${breaker.channel_number}`
              : ""}
          </p>
        </div>
        <div className="measurements-controls">
          <label>
            Measurement
            <select
              aria-label="Measurement metric"
              value={metric}
              onChange={(event) => {
                setMetric(event.target.value);
                setRangeError("");
              }}
            >
              {Object.entries(METRICS).map(([key, config]) => (
                <option key={key} value={key}>
                  {config.label}{config.unit ? ` (${config.unit})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Time range
            <select
              aria-label="Measurement time range"
              value={rangePreset}
              onChange={(event) => {
                setRangePreset(event.target.value);
                setRangeError("");
              }}
            >
              {RANGE_PRESETS.map((range) => (
                <option key={range.value} value={range.value}>
                  {range.label}
                </option>
              ))}
              <option value="custom">Custom range</option>
            </select>
          </label>
        </div>
      </div>

      {rangePreset === "custom" && (
        <form className="measurements-custom-range" onSubmit={applyCustomRange}>
          <label>
            From ({timeZone})
            <input
              type="datetime-local"
              value={customFrom}
              onChange={(event) => {
                setCustomFrom(event.target.value);
                setRangeError("");
              }}
              required
            />
          </label>
          <label>
            To ({timeZone})
            <input
              type="datetime-local"
              value={customTo}
              onChange={(event) => {
                setCustomTo(event.target.value);
                setRangeError("");
              }}
              required
            />
          </label>
          <button type="submit">Apply range</button>
          <p className="measurements-local-time">
            Times are interpreted in your local timezone and sent to the server as ISO timestamps.
          </p>
          {rangeError && (
            <p className="measurements-error" role="alert">{rangeError}</p>
          )}
          {appliedCustomRange && (
            <p className="measurements-local-time">
              Custom range is applied after selecting Apply range.
            </p>
          )}
        </form>
      )}

      <div className="measurements-live" aria-live="polite">
        <div>
          <span className="measurements-stat-label">
            {metricConfig.energy
              ? "Latest cumulative meter reading"
              : `Latest ${metricConfig.label.toLowerCase()}`}
          </span>
          <strong>
            {liveValue === null
              ? "--"
              : `${formatNumber(liveValue, metricConfig.digits)}${metricConfig.unit ? ` ${metricConfig.unit}` : ""}`}
          </strong>
          <span className="measurements-muted">
            {meterFaulted
              ? "Meter fault reported — live reading unavailable"
              : !sensorHealthVerified && breaker?.latest
                ? `Observed ${formatDateTime(breaker.latest.measured_at)} · ${
                    breaker.latest.stale === true ? "stale; " : ""
                  }sensor health unverified`
                : `Observed ${formatDateTime(breaker?.latest?.measured_at)}${
                    breaker?.latest?.stale === true
                      ? " · stale"
                      : breaker?.latest
                        ? " · current"
                        : " · unavailable"
                  }`}
          </span>
        </div>
        {metricConfig.energy && (
          <p>
            The live value is the cumulative meter counter. Historical values below are
            energy used in reported buckets, calculated from counter changes.
          </p>
        )}
      </div>

      <div className="measurements-estimate-row">
        <div>
          <span className="measurements-stat-label">
            Estimated energy from sampled power
          </span>
          <strong>
            {energyEstimateKwh === null
              ? "--"
              : `${formatNumber(energyEstimateKwh, 3)} kWh`}
          </strong>
          <span className="measurements-muted">{rangeLabel}</span>
          <span className="measurements-muted">
            Power data coverage: {powerCoverage}
          </span>
        </div>
        <div>
          <span className="measurements-stat-label">Estimated cost</span>
          <strong>
            {energyEstimateKwh === null
              ? "--"
              : estimatedCost === null
                ? "Add rate"
                : new Intl.NumberFormat(undefined, {
                    style: "currency",
                    currency: "USD",
                  }).format(estimatedCost)}
          </strong>
        </div>
        <label className="measurements-rate">
          Electricity rate
          <span>
            <input
              type="number"
              min="0"
              step="0.001"
              value={electricityRate}
              onChange={(event) => setElectricityRate(event.target.value)}
              aria-label="Electricity rate in US dollars per kilowatt-hour"
              placeholder="0.15"
            />
            <span>USD/kWh</span>
          </span>
        </label>
      </div>
      <p className="measurements-local-time">
        The rate is local to this page and is not saved. Estimated energy uses only
        reported power buckets; gaps are excluded.
      </p>

      {customRangeNeedsApply && (
        <p className="measurements-status" role="status">
          Set a valid custom range and apply it to load historical measurements.
        </p>
      )}
      {!breakerId && (
        <p className="measurements-status">Select a breaker to load measurements.</p>
      )}
      {breakerId && !customRangeNeedsApply && !activeState && (
        <p className="measurements-status" role="status">
          Loading {metricConfig.label.toLowerCase()} history...
        </p>
      )}
      {activeState?.error && !series && (
        <p className="measurements-error" role="alert">
          Could not load historical measurements: {activeState.error}
        </p>
      )}
      {activeState?.error && series && (
        <p className="measurements-status" role="status">
          Could not refresh history. Showing the most recent valid chart data.
        </p>
      )}
      {powerError && (
        <p className="measurements-status" role="status">
          Could not load sampled-power data for the energy estimate: {powerError}
          Historical {metricConfig.label.toLowerCase()} data remains available.
        </p>
      )}

      {hasData && (
        <div className="measurements-chart" aria-label={`${metricConfig.label} history`}>
          <Line data={chartData} options={chartOptions} />
        </div>
      )}
      {activeState && !activeState.error && !hasData && (
        <p className="measurements-status">
          No {metricConfig.label.toLowerCase()} samples are available for this range.
        </p>
      )}

      <div className="measurements-statistics" aria-label="Historical statistics">
        {metricConfig.energy ? (
          <article>
            <span className="measurements-stat-label">
              Metered energy in reported buckets
            </span>
            <strong>{stats.total}</strong>
          </article>
        ) : (
          <>
            <article>
              <span className="measurements-stat-label">Sample-weighted average</span>
              <strong>{stats.average}</strong>
            </article>
            <article>
              <span className="measurements-stat-label">Minimum bucket average</span>
              <strong>{stats.minimum}</strong>
            </article>
            <article>
              <span className="measurements-stat-label">Maximum bucket average</span>
              <strong>{stats.maximum}</strong>
            </article>
          </>
        )}
        <article>
          <span className="measurements-stat-label">Bucket coverage</span>
          <strong>
            {series
              ? `${stats.bucketCount}/${points.length} buckets (${formatNumber(stats.coverage, 1)}%)`
              : "--"}
          </strong>
        </article>
        <article>
          <span className="measurements-stat-label">Source readings</span>
          <strong>{series ? stats.sampleCount : "--"}</strong>
        </article>
        <article>
          <span className="measurements-stat-label">Last refreshed</span>
          <strong>{lastRefresh ? formatDateTime(lastRefresh) : "--"}</strong>
        </article>
      </div>
      <p className="measurements-local-time">
        Historical instant measurements are averages within regular backend buckets.
        Missing buckets remain gaps in the chart. Bucket coverage counts buckets with
        source readings; it does not imply continuous coverage within each bucket.
      </p>
    </section>
  );
}

export default MeasurementsPanel;
