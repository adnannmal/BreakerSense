import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import "./ApplianceLearningPanel.css";

const BASELINE_SECONDS = 15;
const MINIMUM_RECORDING_SECONDS = 10;

const SESSION_STATUSES = ["COMPLETE", "DISCARDED", "RECORDING"];

const QUALITY_LABELS = {
  EVENT_TOO_SHORT: "Load event was too short",
  NO_LOAD_DETECTED: "No active load detected",
  OK: "Accepted by backend quality check",
  TOO_FEW_SAMPLES: "Too few usable readings",
};

function validateSession(session, breakerId) {
  if (
    !session ||
    !session.session_id ||
    String(session.breaker_id) !== String(breakerId) ||
    !SESSION_STATUSES.includes(session.status)
  ) {
    throw new Error("The learning service returned an unexpected session.");
  }
  return session;
}

function validateSessionsResponse(response, breakerId) {
  if (!Array.isArray(response?.sessions)) {
    throw new Error("The learning service returned an unexpected session list.");
  }
  return response.sessions.map((session) => validateSession(session, breakerId));
}

function validateDatasetSummary(response) {
  if (
    !Array.isArray(response?.appliances) ||
    typeof response.ready_to_train !== "boolean" ||
    typeof response.all_meet_target !== "boolean"
  ) {
    throw new Error("The learning service returned an unexpected dataset summary.");
  }
  return response;
}

function validateModelStatus(response) {
  if (!response || !["LEARNING", "READY"].includes(response.status)) {
    throw new Error("The learning service returned an unexpected model status.");
  }
  return response;
}

function formatDateTime(value) {
  if (typeof value !== "string" || !value) return "Unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function formatElapsed(seconds) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(
        remainingSeconds
      ).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(
        2,
        "0"
      )}`;
}

function formatFeature(value, unit = "") {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean"
  ) {
    return "Unavailable";
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return "Unavailable";
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 3,
  }).format(number)}${unit ? ` ${unit}` : ""}`;
}

function qualityLabel(session) {
  if (session.status === "RECORDING") return "Pending until recording stops";
  if (session.quality && QUALITY_LABELS[session.quality]) {
    return QUALITY_LABELS[session.quality];
  }
  return session.quality || "Not reported";
}

function sampleCountLabel(session) {
  if (session.status === "RECORDING") return "Finalized when stopped";
  if (
    session.status === "DISCARDED" &&
    !session.quality &&
    !session.completed_at
  ) {
    return "Not quality-checked";
  }
  return session.sample_count ?? "Unavailable";
}

function SessionDetails({ session }) {
  const details = session.quality_details;
  const features = details?.features;
  return (
    <div className="learning-session-details">
      <dl>
        <div>
          <dt>Session ID</dt>
          <dd>{session.session_id}</dd>
        </div>
        <div>
          <dt>Breaker ID</dt>
          <dd>{session.breaker_id}</dd>
        </div>
        <div>
          <dt>Started</dt>
          <dd>{formatDateTime(session.started_at)}</dd>
        </div>
        <div>
          <dt>Stopped</dt>
          <dd>{formatDateTime(session.ended_at)}</dd>
        </div>
        <div>
          <dt>Quality</dt>
          <dd>{qualityLabel(session)}</dd>
        </div>
        <div>
          <dt>Readings</dt>
          <dd>{sampleCountLabel(session)}</dd>
        </div>
      </dl>
      {details?.reason && (
        <p>
          Backend quality reason:{" "}
          {QUALITY_LABELS[details.reason] || details.reason}
        </p>
      )}
      {details?.onset_detected !== undefined && (
        <p>
          Turn-on change detected: {details.onset_detected ? "Yes" : "No"}
        </p>
      )}
      {details?.steady_samples !== undefined && (
        <p>Steady readings: {details.steady_samples}</p>
      )}
      {details?.note && <p className="learning-backend-note">{details.note}</p>}
      {features && (
        <dl className="learning-feature-list">
          <div>
            <dt>Added real power</dt>
            <dd>{formatFeature(features.power_w, "W")}</dd>
          </div>
          <div>
            <dt>Added current</dt>
            <dd>{formatFeature(features.current_a, "A")}</dd>
          </div>
          <div>
            <dt>Power factor</dt>
            <dd>{formatFeature(features.power_factor)}</dd>
          </div>
          <div>
            <dt>Startup spike ratio</dt>
            <dd>{formatFeature(features.startup_spike_ratio, "x")}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}

export default function ApplianceLearningPanel({ breakerId, breakerLabel }) {
  const [sessionState, setSessionState] = useState(null);
  const [datasetState, setDatasetState] = useState(null);
  const [modelState, setModelState] = useState(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(true);
  const [now, setNow] = useState(0);
  const [applianceLabel, setApplianceLabel] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [detailState, setDetailState] = useState(null);
  const operationInFlight = useRef(false);
  const detailRequestId = useRef(0);

  useEffect(() => {
    const timerId = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timerId);
  }, []);

  useEffect(() => {
    if (!breakerId) return undefined;
    let active = true;

    async function loadLearningData() {
      const [sessionsOutcome, datasetOutcome, modelOutcome] =
        await Promise.allSettled([
          api
            .getMlSessions(breakerId)
            .then((response) =>
              validateSessionsResponse(response, breakerId)
            ),
          api.getMlDatasetSummary().then(validateDatasetSummary),
          api.getMlModelStatus().then(validateModelStatus),
        ]);

      if (active) {
        setSessionState(
          sessionsOutcome.status === "fulfilled"
            ? {
                breakerId,
                sessions: sessionsOutcome.value,
                error: "",
              }
            : {
                breakerId,
                sessions: null,
                error: sessionsOutcome.reason.message,
              }
        );
        setDatasetState(
          datasetOutcome.status === "fulfilled"
            ? { summary: datasetOutcome.value, error: "" }
            : { summary: null, error: datasetOutcome.reason.message }
        );
        setModelState(
          modelOutcome.status === "fulfilled"
            ? { status: modelOutcome.value, error: "" }
            : { status: null, error: modelOutcome.reason.message }
        );
        setRefreshing(false);
      }
    }

    loadLearningData();
    return () => {
      active = false;
    };
  }, [breakerId, refreshVersion]);

  const sessions =
    sessionState?.breakerId === breakerId ? sessionState.sessions || [] : [];
  const sessionsLoaded =
    sessionState?.breakerId === breakerId && Array.isArray(sessionState.sessions);
  const sessionError =
    sessionState?.breakerId === breakerId ? sessionState.error : "";
  const activeSession = sessions.find(
    (session) => session.status === "RECORDING"
  );
  const labels = [
    ...(datasetState?.summary?.appliances || []).map(
      (appliance) => appliance.appliance_label
    ),
    ...sessions.map((session) => session.appliance_label),
  ].filter((label, index, list) => label && list.indexOf(label) === index);

  function updateSession(session) {
    setSessionState((current) =>
      current?.breakerId === breakerId && Array.isArray(current.sessions)
        ? {
            ...current,
            sessions: [
              session,
              ...current.sessions.filter(
                (existing) => existing.session_id !== session.session_id
              ),
            ].sort(
              (left, right) =>
                new Date(right.started_at).getTime() -
                new Date(left.started_at).getTime()
            ),
          }
        : current
    );
    setDetailState((current) =>
      current?.sessionId === session.session_id
        ? { sessionId: session.session_id, session, loading: false, error: "" }
        : current
    );
  }

  async function startRecording(event) {
    event.preventDefault();
    if (
      !breakerId ||
      !sessionsLoaded ||
      activeSession ||
      !applianceLabel.trim() ||
      operationInFlight.current
    ) {
      return;
    }

    operationInFlight.current = true;
    setBusyAction("start");
    setActionError("");
    setActionMessage("");
    try {
      const session = validateSession(
        await api.createMlSession({
          breaker_id: breakerId,
          appliance_label: applianceLabel.trim(),
        }),
        breakerId
      );
      if (session.status !== "RECORDING") {
        throw new Error("The server did not start a recording session.");
      }
      updateSession(session);
      setApplianceLabel("");
      setActionMessage("Recording started. Follow the OFF-baseline prompt below.");
      setRefreshing(true);
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setActionError(`Could not start recording: ${error.message}`);
      setRefreshing(true);
      setRefreshVersion((version) => version + 1);
    } finally {
      operationInFlight.current = false;
      setBusyAction("");
    }
  }

  async function stopRecording() {
    if (!activeSession || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusyAction("stop");
    setActionError("");
    setActionMessage("");
    try {
      const session = validateSession(
        await api.stopMlSession(activeSession.session_id),
        breakerId
      );
      if (session.status !== "COMPLETE") {
        throw new Error("The server did not complete the recording.");
      }
      updateSession(session);
      setActionMessage(
        `Recording stopped. Backend quality: ${qualityLabel(session)}.`
      );
      setRefreshing(true);
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setActionError(`Could not stop recording: ${error.message}`);
      setRefreshing(true);
      setRefreshVersion((version) => version + 1);
    } finally {
      operationInFlight.current = false;
      setBusyAction("");
    }
  }

  async function discardSession(session) {
    if (operationInFlight.current || session.status === "DISCARDED") return;
    const confirmed = window.confirm(
      `Mark the "${session.appliance_label}" recording as discarded? It will be excluded from model training, but this does not delete its measurements from backend storage; normal data retention still applies. ${
        session.status === "RECORDING"
          ? "This also stops the active recording."
          : ""
      }`
    );
    if (!confirmed) return;

    operationInFlight.current = true;
    setBusyAction(`discard:${session.session_id}`);
    setActionError("");
    setActionMessage("");
    try {
      const discarded = validateSession(
        await api.discardMlSession(session.session_id),
        breakerId
      );
      if (discarded.status !== "DISCARDED") {
        throw new Error("The server did not mark the session as discarded.");
      }
      updateSession(discarded);
      setActionMessage(
        "Recording marked as discarded and excluded from training. Source measurements remain subject to normal retention."
      );
      setRefreshing(true);
      setRefreshVersion((version) => version + 1);
    } catch (error) {
      setActionError(`Could not discard recording: ${error.message}`);
      setRefreshing(true);
      setRefreshVersion((version) => version + 1);
    } finally {
      operationInFlight.current = false;
      setBusyAction("");
    }
  }

  async function inspectSession(sessionId) {
    if (detailState?.sessionId === sessionId && detailState.session) {
      setDetailState(null);
      return;
    }

    const requestId = detailRequestId.current + 1;
    detailRequestId.current = requestId;
    setDetailState({ sessionId, loading: true, error: "" });
    try {
      const session = validateSession(
        await api.getMlSession(sessionId),
        breakerId
      );
      if (detailRequestId.current === requestId) {
        setDetailState({ sessionId, session, loading: false, error: "" });
      }
    } catch (error) {
      if (detailRequestId.current === requestId) {
        setDetailState({
          sessionId,
          session: null,
          loading: false,
          error: error.message,
        });
      }
    }
  }

  const startDisabled =
    !breakerId ||
    !sessionsLoaded ||
    Boolean(activeSession) ||
    !applianceLabel.trim() ||
    Boolean(busyAction) ||
    refreshing;
  const startedAt = activeSession?.started_at
    ? new Date(activeSession.started_at).getTime()
    : null;
  const elapsedSeconds =
    startedAt !== null && now
      ? Math.max(0, Math.floor((now - startedAt) / 1000))
      : 0;
  const baselineRemaining = Math.max(0, BASELINE_SECONDS - elapsedSeconds);
  const modelStatus =
    modelState?.status?.status === "READY" ? modelState.status : null;
  const dataset = datasetState?.summary;

  return (
    <section
      className="learning-section"
      aria-labelledby="learning-section-title"
    >
      <div className="learning-section-heading">
        <div>
          <p className="eyebrow">Appliance model data</p>
          <h2 id="learning-section-title">Appliance learning</h2>
          <p className="learning-subtitle">
            {breakerLabel
              ? `Record labeled readings for ${breakerLabel}.`
              : "Select a logical breaker above to manage its recordings."}
          </p>
        </div>
        <button
          className="learning-refresh-button"
          type="button"
          onClick={() => {
            setRefreshing(true);
            setRefreshVersion((version) => version + 1);
          }}
          disabled={!breakerId || refreshing || Boolean(busyAction)}
        >
          {refreshing ? "Refreshing…" : "Refresh status"}
        </button>
      </div>

      {!breakerId && (
        <p className="learning-empty-state">
          Learning sessions require a selected logical breaker.
        </p>
      )}

      {breakerId && (
        <>
          <div className="learning-status-grid">
            <article className="learning-status-card">
              <h3>Dataset readiness</h3>
              {datasetState?.error ? (
                <p className="learning-error" role="alert">
                  Could not load dataset readiness: {datasetState.error}
                </p>
              ) : !dataset ? (
                <p className="learning-muted">Loading dataset summary…</p>
              ) : (
                <>
                  <p
                    className={`learning-readiness ${
                      dataset.ready_to_train
                        ? "learning-readiness--ready"
                        : "learning-readiness--learning"
                    }`}
                  >
                    {dataset.ready_to_train
                      ? "Backend reports enough data to attempt training"
                      : "Backend reports more usable data is needed"}
                  </p>
                  {typeof dataset.target_sessions_per_appliance === "number" && (
                    <p className="learning-muted">
                      Project working target:{" "}
                      {dataset.target_sessions_per_appliance} usable recordings
                      per appliance. This target does not guarantee model
                      readiness or accuracy.
                    </p>
                  )}
                  {dataset.appliances.length === 0 ? (
                    <p className="learning-muted">
                      No labeled appliance data has been recorded yet.
                    </p>
                  ) : (
                    <ul className="learning-dataset-list">
                      {dataset.appliances.map((appliance) => (
                        <li key={appliance.appliance_label}>
                          <span>{appliance.appliance_label}</span>
                          <span>
                            {appliance.usable_sessions ?? 0} usable
                            {appliance.meets_target ? " · target met" : ""}
                            {appliance.low_quality_sessions
                              ? ` · ${appliance.low_quality_sessions} low quality`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {dataset.all_meet_target && (
                    <p className="learning-muted">
                      The backend reports that all listed appliances meet the
                      project target.
                    </p>
                  )}
                </>
              )}
            </article>

            <article className="learning-status-card">
              <h3>Model status</h3>
              {modelState?.error ? (
                <p className="learning-error" role="alert">
                  Could not load model status: {modelState.error}
                </p>
              ) : !modelState?.status ? (
                <p className="learning-muted">Loading model status…</p>
              ) : (
                <>
                  <p
                    className={`learning-readiness ${
                      modelStatus
                        ? "learning-readiness--ready"
                        : "learning-readiness--learning"
                    }`}
                  >
                    {modelStatus ? "Model ready" : "Model learning"}
                  </p>
                  {modelState.status.model_version && (
                    <p className="learning-muted">
                      Version: {modelState.status.model_version}
                    </p>
                  )}
                  {modelState.status.trained_at && (
                    <p className="learning-muted">
                      Last trained:{" "}
                      {formatDateTime(modelState.status.trained_at)}
                    </p>
                  )}
                </>
              )}
              <p className="learning-training-note">
                Model training is not enabled here pending Darren’s approval of
                the workflow and endpoint access.
              </p>
            </article>
          </div>

          <div className="learning-workflow-grid">
            <article className="learning-workflow-card">
              <h3>Record an appliance</h3>
              <ol className="learning-instructions">
                <li>Turn the appliance OFF before starting a recording.</li>
                <li>
                  Leave it OFF for about {BASELINE_SECONDS} seconds to capture a
                  baseline.
                </li>
                <li>
                  When prompted, switch it ON and leave it running steadily.
                </li>
                <li>
                  Stop the recording; the backend then evaluates its quality.
                </li>
              </ol>
              <p className="learning-confirmation-note">
                Timing guidance follows the current backend classifier note and
                is pending confirmation with Darren. The backend enforces a
                minimum recording length of {MINIMUM_RECORDING_SECONDS} seconds;
                this alone does not guarantee usable data.
              </p>
              <form className="learning-start-form" onSubmit={startRecording}>
                <label htmlFor="learning-appliance-label">
                  Appliance label
                </label>
                <input
                  id="learning-appliance-label"
                  list="learning-appliance-labels"
                  value={applianceLabel}
                  onChange={(event) => setApplianceLabel(event.target.value)}
                  maxLength={40}
                  placeholder="e.g. desk lamp"
                  autoComplete="off"
                  disabled={Boolean(busyAction) || Boolean(activeSession)}
                />
                <datalist id="learning-appliance-labels">
                  {labels.map((label) => (
                    <option key={label} value={label} />
                  ))}
                </datalist>
                <p className="learning-field-hint">
                  Enter a new label or choose an existing one. The server
                  validates and normalizes it.
                </p>
                <button
                  className="learning-primary-button"
                  type="submit"
                  disabled={startDisabled}
                >
                  {busyAction === "start"
                    ? "Starting recording…"
                    : activeSession
                      ? "Recording already active"
                      : "Start recording"}
                </button>
              </form>
            </article>

            <article className="learning-workflow-card">
              <h3>Current recording</h3>
              {!sessionsLoaded && !sessionError && (
                <p className="learning-muted">Loading this breaker’s sessions…</p>
              )}
              {sessionError && (
                <div>
                  <p className="learning-error" role="alert">
                    Could not load sessions: {sessionError}
                  </p>
                  <button
                    className="learning-secondary-button"
                    type="button"
                    onClick={() => {
                      setRefreshing(true);
                      setRefreshVersion((version) => version + 1);
                    }}
                    disabled={refreshing}
                  >
                    Retry
                  </button>
                </div>
              )}
              {sessionsLoaded && !activeSession && !sessionError && (
                <p className="learning-muted">
                  No recording is active for this breaker.
                </p>
              )}
              {activeSession && (
                <div className="learning-active-session">
                  <p className="learning-session-label">
                    {activeSession.appliance_label}
                  </p>
                  <p>
                    Started: {formatDateTime(activeSession.started_at)}
                  </p>
                  <p className="learning-elapsed">
                    Elapsed: {formatElapsed(elapsedSeconds)}
                  </p>
                  <p className="learning-sample-note">
                    Sample count and quality are finalized by the backend when
                    you stop.
                  </p>
                  <div
                    className={`learning-stage ${
                      baselineRemaining === 0
                        ? "learning-stage--on"
                        : "learning-stage--off"
                    }`}
                    role="status"
                    aria-live="polite"
                  >
                    {baselineRemaining > 0 ? (
                      <>
                        <strong>Baseline capture: keep the appliance OFF</strong>
                        <span>
                          Switch it ON in {formatElapsed(baselineRemaining)}.
                        </span>
                      </>
                    ) : (
                      <>
                        <strong>Switch the appliance ON now</strong>
                        <span>
                          Leave it running steadily, then stop to check data
                          quality.
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    className="learning-primary-button"
                    type="button"
                    onClick={stopRecording}
                    disabled={
                      busyAction !== "" ||
                      elapsedSeconds < MINIMUM_RECORDING_SECONDS
                    }
                  >
                    {busyAction === "stop"
                      ? "Stopping recording…"
                      : `Stop recording${
                          elapsedSeconds < MINIMUM_RECORDING_SECONDS
                            ? ` (${MINIMUM_RECORDING_SECONDS - elapsedSeconds}s minimum)`
                            : ""
                        }`}
                  </button>
                </div>
              )}
            </article>
          </div>

          {actionError && (
            <p className="learning-error" role="alert">
              {actionError}
            </p>
          )}
          {actionMessage && (
            <p className="learning-success" role="status">
              {actionMessage}
            </p>
          )}

          <section
            className="learning-history"
            aria-labelledby="learning-history-heading"
          >
            <div className="learning-history-heading">
              <div>
                <h3 id="learning-history-heading">Recording history</h3>
                <p>Sessions returned by the backend for this breaker.</p>
              </div>
            </div>
            {sessionsLoaded && sessions.length === 0 && (
              <p className="learning-muted">No recordings have been saved.</p>
            )}
            {sessionsLoaded && sessions.length > 0 && (
              <ul className="learning-session-list">
                {sessions.map((session) => (
                  <li
                    className="learning-session-row"
                    key={session.session_id}
                  >
                    <div className="learning-session-summary">
                      <strong>{session.appliance_label}</strong>
                      <span className={`learning-status learning-status--${session.status.toLowerCase()}`}>
                        {session.status.toLowerCase()}
                      </span>
                      <span>Started {formatDateTime(session.started_at)}</span>
                      <span>Quality: {qualityLabel(session)}</span>
                      <span>
                        Readings: {sampleCountLabel(session)}
                      </span>
                      {session.is_simulated && (
                        <span className="learning-simulated">
                          Simulated; excluded from real-data readiness
                        </span>
                      )}
                    </div>
                    <div className="learning-session-actions">
                      <button
                        className="learning-secondary-button"
                        type="button"
                        onClick={() => inspectSession(session.session_id)}
                        disabled={
                          Boolean(busyAction) ||
                          (detailState?.sessionId === session.session_id &&
                            Boolean(detailState.loading))
                        }
                      >
                        {detailState?.sessionId === session.session_id &&
                        detailState.session
                          ? "Hide details"
                          : "Inspect"}
                      </button>
                      {session.status !== "DISCARDED" && (
                        <button
                          className="learning-discard-button"
                          type="button"
                          onClick={() => discardSession(session)}
                          disabled={Boolean(busyAction)}
                        >
                          {busyAction === `discard:${session.session_id}`
                            ? "Discarding…"
                            : "Discard"}
                        </button>
                      )}
                    </div>
                    {detailState?.sessionId === session.session_id && (
                      <div className="learning-detail-container">
                        {detailState.loading && (
                          <p className="learning-muted">
                            Loading session details…
                          </p>
                        )}
                        {detailState.error && (
                          <p className="learning-error" role="alert">
                            Could not inspect session: {detailState.error}
                          </p>
                        )}
                        {detailState.session && (
                          <SessionDetails session={detailState.session} />
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
