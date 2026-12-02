import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import "./AIInsightsPanel.css";

const REFRESH_INTERVAL_MS = 15000;

const STATUS_LABELS = {
  LEARNING: "Model learning",
  NO_RECENT_DATA: "No recent data",
  NO_LOAD: "No active load",
  WAITING: "Waiting for readings",
  UNKNOWN: "Unknown appliance",
  PREDICTED: "Appliance identified",
  INSUFFICIENT_DATA: "Insufficient data",
  OK: "Prediction available",
};

const FEATURE_FIELDS = [
  ["power_w", "Added real power", "W"],
  ["current_a", "Added current", "A"],
  ["apparent_power_va", "Added apparent power", "VA"],
  ["power_factor", "Power factor", ""],
  ["power_cv", "Power variation", ""],
  ["startup_spike_ratio", "Startup spike ratio", "x"],
];

const REASON_MESSAGES = {
  APPLIANCE_TURNED_OFF: "The load turned off during the analysis window.",
  EVENT_TOO_SHORT: "The active load window was too short to identify.",
  LOAD_CHANGING: "The load is changing; wait for stable readings before analyzing.",
  LOAD_JUST_CHANGED: "The load just changed; wait for more stable readings.",
  NO_LOAD_DETECTED: "The model did not detect an active load in the readings.",
  TOO_FEW_SAMPLES: "The model needs more readings before it can identify this load.",
};

const BREAKER_STATUSES = [
  "INSUFFICIENT_DATA",
  "LEARNING",
  "NO_LOAD",
  "NO_RECENT_DATA",
  "OK",
  "PREDICTED",
  "UNKNOWN",
  "WAITING",
];

function finiteNumber(value) {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean"
  ) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatNumber(value, maximumFractionDigits = 2) {
  const number = finiteNumber(value);
  return number === null
    ? null
    : new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(number);
}

function formatDateTime(value) {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString([], {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function statusMessage(result) {
  if (typeof result?.message === "string" && result.message) {
    return result.message;
  }
  if (typeof result?.reason === "string" && result.reason) {
    return (
      REASON_MESSAGES[result.reason] ||
      result.reason.replace(/_/g, " ").toLowerCase()
    );
  }
  switch (result?.status) {
    case "LEARNING":
      return "No trained appliance model is available for this account yet.";
    case "NO_RECENT_DATA":
      return "The breaker has not reported a recent measurement.";
    case "NO_LOAD":
      return "The model did not detect an active load on this breaker.";
    case "WAITING":
      return "Load is present; the model is waiting for enough readings.";
    case "INSUFFICIENT_DATA":
      return "The available readings are not sufficient for a prediction.";
    case "UNKNOWN":
      return result?.guess?.unknown_reason || result?.unknown_reason || "The model could not identify this load.";
    default:
      return "";
  }
}

function validateBreakerResponse(response, breakerId) {
  if (
    !response ||
    String(response.breaker_id) !== String(breakerId) ||
    !BREAKER_STATUSES.includes(response.status)
  ) {
    throw new Error("The AI service returned an unexpected breaker response.");
  }
  return response;
}

function validateModelStatus(response) {
  if (
    !response ||
    !["READY", "LEARNING"].includes(response.status)
  ) {
    throw new Error("The AI service returned an unexpected model status.");
  }
  return response;
}

function ApplianceEvidence({ result }) {
  const features = result?.features;
  const availableFeatures = features
    ? FEATURE_FIELDS.map(([key, label, unit]) => {
        const value = formatNumber(features[key], 3);
        return value === null ? null : { key, label, unit, value };
      }).filter(Boolean)
    : [];
  const observedPower = formatNumber(
    result?.reading?.power_w ?? result?.power_w
  );
  const observedAt = formatDateTime(
    result?.reading?.measured_at ??
      result?.window?.steady_to ??
      result?.window?.to ??
      result?.measured_at ??
      result?.guess?.measured_at ??
      result?.guess?.predicted_at ??
      result?.predicted_at
  );

  if (!availableFeatures.length && observedPower === null && !observedAt) {
    return null;
  }

  return (
    <div className="ai-evidence">
      <h4>Backend evidence</h4>
      {observedPower !== null && (
        <p>
          Latest measured real power: <strong>{observedPower} W</strong>
        </p>
      )}
      {observedAt && <p>Observation time: {observedAt}</p>}
      {availableFeatures.length > 0 && (
        <dl>
          {availableFeatures.map(({ key, label, unit, value }) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>
                {value}
                {unit ? ` ${unit}` : ""}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function AppliancePrediction({ result }) {
  if (!result) {
    return <p className="ai-empty-state">Waiting for breaker data.</p>;
  }

  const status = result.status;
  const label =
    typeof result.appliance_label === "string" && result.appliance_label
      ? result.appliance_label
      : null;
  const confidence = finiteNumber(
    result.confidence ?? result.guess?.confidence
  );
  const showConfidence =
    confidence !== null && confidence >= 0 && confidence <= 1;
  const confidenceMethod =
    result.confidence_method || result.guess?.confidence_method;
  const basis =
    typeof result.basis === "string" && result.basis
      ? result.basis
      : null;
  const explanation =
    result.unknown_reason ||
    result.guess?.unknown_reason ||
    statusMessage(result);
  const predictedAt = formatDateTime(
    result.predicted_at || result.guess?.predicted_at
  );
  const isPrediction =
    status === "PREDICTED" || status === "UNKNOWN" || status === "OK";

  return (
    <div className="ai-prediction">
      <p className="ai-status-label">{STATUS_LABELS[status] || status}</p>
      {isPrediction && label && (
        <p className="ai-appliance-name">{label}</p>
      )}
      {!isPrediction && explanation && (
        <p className="ai-state-message">{explanation}</p>
      )}
      {isPrediction && explanation && status !== "PREDICTED" && (
        <p className="ai-state-message">{explanation}</p>
      )}
      {isPrediction && showConfidence && (
        <div className="ai-confidence">
          <span>
            Heuristic match score{" "}
            <strong>{Math.round(confidence * 100)}%</strong>
          </span>
          <div
            className="ai-confidence-track"
            role="meter"
            aria-label="Heuristic match score"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(confidence * 100)}
          >
            <span style={{ width: `${confidence * 100}%` }} />
          </div>
          {confidenceMethod && (
            <small>Scoring method: {confidenceMethod}</small>
          )}
        </div>
      )}
      {isPrediction && basis && (
        <p className="ai-basis">
          <strong>Model basis:</strong> {basis}
        </p>
      )}
      {predictedAt && <p className="ai-predicted-at">Predicted: {predictedAt}</p>}
      <ApplianceEvidence result={result} />
    </div>
  );
}

function ModelStatus({ status, error, loading }) {
  if (loading && !status && !error) {
    return <p className="ai-empty-state">Loading model status…</p>;
  }
  if (error) {
    return <p className="ai-error" role="alert">{error}</p>;
  }
  if (!status) {
    return <p className="ai-empty-state">Model status is unavailable.</p>;
  }

  const accuracy = finiteNumber(status.holdout_accuracy);
  const trainedAt = formatDateTime(status.trained_at);
  return (
    <div className="ai-model-status">
      <p className={`ai-model-badge ai-model-badge--${status.status.toLowerCase()}`}>
        {status.status === "READY" ? "Model ready" : "Learning"}
      </p>
      {status.model_version && (
        <p>
          Version: <strong>{status.model_version}</strong>
        </p>
      )}
      {trainedAt && <p>Last trained: {trainedAt}</p>}
      {accuracy !== null && accuracy >= 0 && accuracy <= 1 && (
        <p>
          Holdout accuracy:{" "}
          <strong>{Math.round(accuracy * 100)}%</strong>
        </p>
      )}
      {Array.isArray(status.labels) && status.labels.length > 0 && (
        <p>Trained labels: {status.labels.join(", ")}</p>
      )}
      {status.status === "LEARNING" && (
        <p className="ai-state-message">
          No trained appliance model is available yet.
        </p>
      )}
    </div>
  );
}

export default function AIInsightsPanel({
  deviceLabel,
  breakers = [],
  breakerId,
  breakerListLoading = false,
  breakerListError = "",
  onBreakerChange,
}) {
  const [liveState, setLiveState] = useState(null);
  const [analysisResult, setAnalysisResult] = useState(null);
  const [analysisExpired, setAnalysisExpired] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const pollingInFlight = useRef(false);
  const analysisInFlight = useRef(false);

  useEffect(() => {
    if (!analysisResult) return undefined;
    const remainingTime = Math.max(
      0,
      REFRESH_INTERVAL_MS - (Date.now() - analysisResult.receivedAt)
    );
    const timeoutId = window.setTimeout(
      () => setAnalysisExpired(true),
      remainingTime
    );
    return () => window.clearTimeout(timeoutId);
  }, [analysisResult]);

  useEffect(() => {
    if (!breakerId) return undefined;

    let active = true;
    async function refresh() {
      if (pollingInFlight.current || analysisInFlight.current) return;
      pollingInFlight.current = true;
      try {
        const [modelOutcome, guessOutcome] = await Promise.allSettled([
          api.getMlModelStatus().then(validateModelStatus),
          api
            .getMlCurrentGuess(breakerId)
            .then((response) => validateBreakerResponse(response, breakerId)),
        ]);

        if (active) {
          const modelStatus =
            modelOutcome.status === "fulfilled" ? modelOutcome.value : null;
          const modelError =
            modelOutcome.status === "rejected"
              ? modelOutcome.reason.message
              : "";
          const currentGuess =
            guessOutcome.status === "fulfilled" ? guessOutcome.value : null;
          const guessError =
            guessOutcome.status === "rejected"
              ? guessOutcome.reason.message
              : "";

          setLiveState({
            breakerId,
            modelStatus,
            modelError,
            currentGuess,
            guessError,
            loading: false,
          });
          if (!currentGuess || currentGuess.status !== "WAITING") {
            setAnalysisResult(null);
          }
        }
      } finally {
        pollingInFlight.current = false;
      }
    }

    refresh();
    const intervalId = window.setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [breakerId, refreshVersion]);

  const activeState =
    liveState?.breakerId === breakerId ? liveState : null;
  const liveLoading = !activeState || activeState.loading;
  const modelStatus = activeState?.modelStatus || null;
  const currentGuess = activeState?.currentGuess || null;
  const liveStatusBlocksPreviousResult = [
    "LEARNING",
    "NO_RECENT_DATA",
    "NO_LOAD",
  ].includes(currentGuess?.status);
  const recentAnalysis =
    analysisResult && !analysisExpired ? analysisResult.response : null;
  const displayedResult = liveStatusBlocksPreviousResult
    ? currentGuess
    : recentAnalysis || currentGuess;
  const selectedBreaker = breakers.find(
    (breaker) => String(breaker.breaker_id) === String(breakerId)
  );
  const breakerOptions = breakers.map((breaker) => {
    const name =
      breaker.name ||
      breaker.label ||
      `Channel ${breaker.channel_number ?? "?"}`;
    return {
      id: breaker.breaker_id,
      label: `${name}${breaker.is_legacy_alias ? " (primary)" : ""}`,
    };
  });

  async function analyzeRecentReadings() {
    if (!breakerId || analysisInFlight.current) return;
    if (pollingInFlight.current) {
      setAnalysisError("Live status is refreshing. Try again in a moment.");
      return;
    }

    analysisInFlight.current = true;
    setAnalysisLoading(true);
    setAnalysisError("");
    let shouldRefresh = false;
    try {
      const result = validateBreakerResponse(
        await api.getMlPrediction(breakerId),
        breakerId
      );
      setAnalysisResult({ response: result, receivedAt: Date.now() });
      setAnalysisExpired(false);
      shouldRefresh = true;
    } catch (error) {
      setAnalysisError(error.message);
    } finally {
      analysisInFlight.current = false;
      setAnalysisLoading(false);
      if (shouldRefresh) {
        setRefreshVersion((version) => version + 1);
      }
    }
  }

  return (
    <section className="ai-insights-section" aria-labelledby="ai-insights-title">
      <header className="ai-insights-header">
        <div>
          <p className="eyebrow">Model-powered monitoring</p>
          <h2 id="ai-insights-title">AI appliance identification</h2>
          <p className="ai-insights-description">
            {deviceLabel
              ? `Live model results for ${deviceLabel}.`
              : "Live model results for the selected controller."}
          </p>
        </div>
        <label className="ai-breaker-picker">
          <span>Logical breaker</span>
          <select
            value={breakerId || ""}
            onChange={(event) => onBreakerChange?.(event.target.value)}
            disabled={breakerListLoading || breakerOptions.length === 0}
          >
            {breakerOptions.length === 0 && (
              <option value="">
                {breakerListLoading ? "Loading circuits…" : "No circuits available"}
              </option>
            )}
            {breakerOptions.map((breaker) => (
              <option key={breaker.id} value={breaker.id}>
                {breaker.label}
              </option>
            ))}
          </select>
        </label>
      </header>

      {breakerListError && (
        <p className="ai-error" role="alert">
          Could not load breaker channels: {breakerListError}
        </p>
      )}
      {!breakerListLoading && breakers.length === 0 && !breakerListError && (
        <p className="ai-empty-state">
          No logical breakers are registered to this controller yet.
        </p>
      )}

      {breakerId && (
        <div className="ai-insights-grid">
          <article className="ai-panel">
            <div className="ai-panel-heading">
              <div>
                <h3>Current prediction</h3>
                <p>
                  {selectedBreaker?.name ||
                    `Channel ${selectedBreaker?.channel_number ?? ""}`}
                </p>
              </div>
              {currentGuess?.status && (
                <span className="ai-panel-count">
                  {STATUS_LABELS[currentGuess.status] || currentGuess.status}
                </span>
              )}
            </div>
            {activeState?.guessError && !currentGuess && (
              <p className="ai-error" role="alert">
                Could not load live prediction: {activeState.guessError}
              </p>
            )}
            {!displayedResult && liveLoading && (
              <p className="ai-empty-state" role="status">
                Loading live breaker prediction…
              </p>
            )}
            {displayedResult && <AppliancePrediction result={displayedResult} />}
            <button
              className="ai-action-button"
              type="button"
              onClick={analyzeRecentReadings}
              disabled={
                analysisLoading ||
                !modelStatus ||
                modelStatus.status !== "READY"
              }
            >
              {analysisLoading ? "Analyzing readings…" : "Analyze recent readings"}
            </button>
            {analysisError && (
              <p className="ai-error" role="alert">
                Could not analyze recent readings: {analysisError}
              </p>
            )}
          </article>

          <article className="ai-panel">
            <div className="ai-panel-heading">
              <div>
                <h3>Appliance model</h3>
                <p>Model status and training metadata</p>
              </div>
            </div>
            <ModelStatus
              status={modelStatus}
              error={activeState?.modelError || ""}
              loading={liveLoading}
            />
          </article>

          <article className="ai-panel ai-unavailable-panel">
            <div className="ai-panel-heading">
              <div>
                <h3>Anomaly detection</h3>
                <p>Live anomaly results</p>
              </div>
              <span className="ai-panel-count">Unavailable</span>
            </div>
            <p className="ai-state-message">
              No live anomaly-detection endpoint is available in the current
              backend integration. No anomaly is being inferred or displayed.
            </p>
          </article>

          <article className="ai-panel ai-unavailable-panel">
            <div className="ai-panel-heading">
              <div>
                <h3>AI notifications</h3>
                <p>Model-generated notifications</p>
              </div>
              <span className="ai-panel-count">Unavailable</span>
            </div>
            <p className="ai-state-message">
              No AI notification endpoint is available in the current backend
              integration. Dashboard alerts remain separate below.
            </p>
          </article>
        </div>
      )}
    </section>
  );
}
