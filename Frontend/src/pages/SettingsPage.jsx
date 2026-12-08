import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import PanelBreakerSelector from "../components/PanelBreakerSelector";
import usePanelHierarchy from "../hooks/usePanelHierarchy";
import "./SettingsPage.css";

const EMPTY_SETTINGS = {
  name: "",
  location: "",
  rated_current_a: "",
  voltage_threshold: "",
  current_threshold: "",
  power_threshold: "",
};

function settingsFromBreaker(breaker) {
  if (!breaker?.thresholds) {
    throw new Error("The server returned incomplete breaker settings.");
  }
  return {
    name: breaker.name ?? "",
    location: breaker.location ?? "",
    rated_current_a:
      breaker.rated_current_a == null ? "" : String(breaker.rated_current_a),
    voltage_threshold:
      breaker.thresholds.voltage_threshold == null
        ? ""
        : String(breaker.thresholds.voltage_threshold),
    current_threshold:
      breaker.thresholds.current_threshold == null
        ? ""
        : String(breaker.thresholds.current_threshold),
    power_threshold:
      breaker.thresholds.power_threshold == null
        ? ""
        : String(breaker.thresholds.power_threshold),
  };
}

function numberOrNull(value, label) {
  const normalized = value.trim();
  if (!normalized) return null;
  const number = Number(normalized);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`${label} must be a non-negative number or left blank.`);
  }
  return number;
}

function SettingsPage() {
  const navigate = useNavigate();
  const hierarchy = usePanelHierarchy();
  const {
    panels,
    breakers,
    selectedPanel,
    selectedPanelId,
    selectedBreaker,
    selectedBreakerId,
    selectPanel,
    selectBreaker,
    loadingPanels,
    panelError,
  } = hierarchy;
  const selectedControllerId = selectedBreaker?.controller_id || "";
  const [settingsState, setSettingsState] = useState(null);
  const [draft, setDraft] = useState(EMPTY_SETTINGS);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const saveInFlight = useRef(false);

  const currentSettingsState =
    settingsState?.breakerId === selectedBreakerId ? settingsState : null;
  const loadingSettings =
    Boolean(selectedBreakerId) && (!currentSettingsState || currentSettingsState.loading);
  const settingsError = currentSettingsState?.error || "";
  const savedSettings = currentSettingsState?.savedSettings || null;
  const breakerData = currentSettingsState?.breakerData || null;
  const protectionConfig = currentSettingsState?.protectionConfig || null;
  const protectionError = currentSettingsState?.protectionError || "";
  const isDirty =
    savedSettings !== null &&
    Object.keys(EMPTY_SETTINGS).some(
      (field) => draft[field] !== savedSettings[field]
    );
  const dashboardHref = selectedBreakerId
    ? `/success?${selectedPanelId ? `panel_id=${encodeURIComponent(selectedPanelId)}&` : ""}controller_id=${encodeURIComponent(selectedControllerId)}&breaker_id=${encodeURIComponent(selectedBreakerId)}`
    : "/success";

  useEffect(() => {
    if (!selectedBreakerId) return undefined;

    let active = true;

    async function loadSettings() {
      try {
        const result = await api.getBreaker(selectedBreakerId);
        if (result?.breaker_id !== selectedBreakerId) {
          throw new Error("The server returned settings for a different breaker.");
        }
        const values = settingsFromBreaker(result);
        let fullProtectionConfig = result.protection_config || null;
        let protectionConfigError = "";
        if (result.capabilities?.protection_config_remote === true) {
          try {
            fullProtectionConfig = await api.getProtectionConfig(selectedBreakerId);
            if (fullProtectionConfig?.breaker_id !== selectedBreakerId) {
              throw new Error("The server returned protection settings for a different breaker.");
            }
          } catch (error) {
            protectionConfigError = error.message;
          }
        }
        if (active) {
          setSettingsState({
            breakerId: selectedBreakerId,
            loading: false,
            error: "",
            savedSettings: values,
            breakerData: result,
            protectionConfig: fullProtectionConfig,
            protectionError: protectionConfigError,
          });
          setDraft(values);
        }
      } catch (error) {
        if (active) {
          setSettingsState({
            breakerId: selectedBreakerId,
            loading: false,
            error: error.message,
            savedSettings: null,
            breakerData: null,
            protectionConfig: null,
            protectionError: "",
          });
        }
      }
    }

    loadSettings();
    return () => {
      active = false;
    };
  }, [selectedBreakerId]);

  function handleDraftChange(event) {
    const { name, value } = event.target;
    setDraft((current) => ({ ...current, [name]: value }));
    setSettingsState((current) =>
      current?.breakerId === selectedBreakerId
        ? { ...current, error: "" }
        : current
    );
    setSaveMessage("");
  }

  function canDiscardSettings() {
    return (
      !isDirty ||
      window.confirm("Discard your unsaved breaker settings changes?")
    );
  }

  function resetForSelectionChange() {
    setSettingsState(null);
    setDraft(EMPTY_SETTINGS);
    setSaveMessage("");
  }

  function resetDraft() {
    if (!savedSettings || isSaving) return;
    setDraft(savedSettings);
    setSettingsState((current) =>
      current?.breakerId === selectedBreakerId
        ? { ...current, error: "" }
        : current
    );
    setSaveMessage("");
  }

  function cancelChanges() {
    if (isSaving) return;
    if (!canDiscardSettings()) return;
    navigate(dashboardHref, { viewTransition: true });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!selectedBreakerId || saveInFlight.current || !isDirty) return;

    let settings;
    try {
      if (draft.name.length > 100 || draft.location.length > 100) {
        throw new Error("Name and location must each be 100 characters or fewer.");
      }
      settings = {
        name: draft.name.trim() || null,
        location: draft.location.trim() || null,
        rated_current_a: numberOrNull(draft.rated_current_a, "Rated current"),
        thresholds: {
          voltage_threshold: numberOrNull(
            draft.voltage_threshold,
            "Voltage warning threshold"
          ),
          current_threshold: numberOrNull(
            draft.current_threshold,
            "Current warning threshold"
          ),
          power_threshold: numberOrNull(
            draft.power_threshold,
            "Power warning threshold"
          ),
        },
      };
    } catch (error) {
      setSettingsState((current) =>
        current?.breakerId === selectedBreakerId
          ? { ...current, error: error.message }
          : current
      );
      return;
    }

    saveInFlight.current = true;
    setIsSaving(true);
    setSettingsState((current) =>
      current?.breakerId === selectedBreakerId
        ? { ...current, error: "" }
        : current
    );
    setSaveMessage("");
    try {
      const result = await api.updateBreaker(selectedBreakerId, settings);
      if (result?.breaker_id !== selectedBreakerId) {
        throw new Error("Settings could not be verified for the selected breaker.");
      }
      const values = settingsFromBreaker(result);
      setSettingsState({
        breakerId: selectedBreakerId,
        loading: false,
        error: "",
        savedSettings: values,
        breakerData: result,
        protectionConfig: currentSettingsState?.protectionConfig || result.protection_config || null,
        protectionError: currentSettingsState?.protectionError || "",
      });
      setDraft(values);
      setSaveMessage("Settings saved. The dashboard will use the saved warning thresholds.");
    } catch (error) {
      setSettingsState((current) =>
        current?.breakerId === selectedBreakerId
          ? { ...current, error: error.message }
          : current
      );
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
  }

  return (
    <div className="settings-page">
      <main className="settings-content">
        <div className="settings-intro">
          <p className="settings-eyebrow">BREAKER SETTINGS</p>
          <h1>Breaker settings</h1>
          <p>Update the selected circuit’s details and notification warning thresholds.</p>
        </div>

        <section className="settings-card" aria-labelledby="selected-breaker-heading">
          <div className="settings-card__heading">
            <div>
              <p className="settings-eyebrow">SELECTED RESOURCE</p>
              <h2 id="selected-breaker-heading">
                {selectedBreaker?.name ||
                  (selectedBreaker
                    ? `Channel ${selectedBreaker.channel_number}`
                    : "Choose a breaker")}
              </h2>
            </div>
            {selectedBreaker && (
              <span className="settings-resource-id">
                Channel {selectedBreaker.channel_number}
              </span>
            )}
          </div>

          {loadingPanels && <p role="status">Loading panels and breakers...</p>}
          {!loadingPanels && panels.length === 0 && hierarchy.unassignedBreakers.length === 0 && !panelError && (
            <p className="settings-empty">
              No breakers are registered yet. Add a panel and assign breakers from the dashboard.
            </p>
          )}
          {panelError && <p className="settings-error" role="alert">{panelError}</p>}

          {!loadingPanels && (
            <PanelBreakerSelector
              panels={panels}
              breakers={breakers}
              selectedPanelId={selectedPanelId}
              selectedBreakerId={selectedBreakerId}
              disabled={isSaving}
              onPanelChange={(value) => {
                if (!canDiscardSettings()) return;
                resetForSelectionChange();
                selectPanel(value);
                setSaveMessage("");
              }}
              onBreakerChange={(value) => {
                if (!canDiscardSettings()) return;
                resetForSelectionChange();
                selectBreaker(value);
              }}
            />
          )}

          {!loadingPanels && selectedPanel && breakers.length === 0 && !panelError && (
            <p className="settings-empty">
              This panel has no breakers yet. It remains available for future assignments.
            </p>
          )}
          {loadingSettings && <p className="settings-message" role="status">Loading saved settings...</p>}

          {selectedBreakerId && savedSettings && !loadingSettings && (
            <form className="settings-form" onSubmit={handleSubmit}>
              <div className="settings-field-grid">
                <label>
                  Breaker name
                  <input
                    name="name"
                    value={draft.name}
                    onChange={handleDraftChange}
                    maxLength={100}
                    autoComplete="off"
                    disabled={isSaving}
                  />
                </label>
                <label>
                  Location
                  <input
                    name="location"
                    value={draft.location}
                    onChange={handleDraftChange}
                    maxLength={100}
                    autoComplete="off"
                    disabled={isSaving}
                  />
                </label>
                <label>
                  Rated current
                  <span className="settings-input-unit">
                    <input
                      name="rated_current_a"
                      type="number"
                      min="0"
                      step="any"
                      value={draft.rated_current_a}
                      onChange={handleDraftChange}
                      placeholder="Not set"
                      disabled={isSaving}
                    />
                    <span>A</span>
                  </span>
                  <span className="settings-hint">
                    Software-recorded rating only; this does not change hardware protection.
                  </span>
                </label>
              </div>

              <fieldset className="settings-thresholds">
                <legend>Notification warning thresholds</legend>
                <p className="settings-hint">
                  Leave a threshold blank to disable that notification threshold.
                </p>
                <div className="settings-field-grid">
                  <label>
                    Voltage warning
                    <span className="settings-input-unit">
                      <input
                        name="voltage_threshold"
                        type="number"
                        min="0"
                        step="any"
                        value={draft.voltage_threshold}
                        onChange={handleDraftChange}
                        placeholder="Not set"
                        disabled={isSaving}
                      />
                      <span>V</span>
                    </span>
                  </label>
                  <label>
                    Current warning
                    <span className="settings-input-unit">
                      <input
                        name="current_threshold"
                        type="number"
                        min="0"
                        step="any"
                        value={draft.current_threshold}
                        onChange={handleDraftChange}
                        placeholder="Not set"
                        disabled={isSaving}
                      />
                      <span>A</span>
                    </span>
                  </label>
                  <label>
                    Real power warning
                    <span className="settings-input-unit">
                      <input
                        name="power_threshold"
                        type="number"
                        min="0"
                        step="any"
                        value={draft.power_threshold}
                        onChange={handleDraftChange}
                        placeholder="Not set"
                        disabled={isSaving}
                      />
                      <span>W</span>
                    </span>
                  </label>
                </div>
              </fieldset>

              <div className="settings-safety-notice">
                <strong>These are notification settings, not trip controls.</strong>
                <p>
                  Changing warning thresholds does not change firmware trip limits,
                  alter a protective breaker rating, de-energize a circuit, or reset
                  a latched fault. Hardware trip configuration is not available here.
                </p>
              </div>

              {settingsError && (
                <p className="settings-error" role="alert">{settingsError}</p>
              )}
              {saveMessage && (
                <p className="settings-success" role="status" aria-live="polite">
                  {saveMessage}
                </p>
              )}

              <div className="settings-actions">
                <button
                  className="settings-button settings-button--quiet"
                  type="button"
                  onClick={resetDraft}
                  disabled={!isDirty || isSaving}
                >
                  Reset changes
                </button>
                <button
                  className="settings-button settings-button--quiet"
                  type="button"
                  onClick={cancelChanges}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button
                  className="settings-button settings-button--primary"
                  type="submit"
                  disabled={isSaving || loadingSettings || !isDirty}
                >
                  {isSaving ? "Saving..." : "Save settings"}
                </button>
              </div>
            </form>
          )}

          {settingsError && !savedSettings && (
            <p className="settings-error" role="alert">{settingsError}</p>
          )}

          {breakerData && !loadingSettings && (
            <section className="settings-protection" aria-labelledby="protection-heading">
              <div>
                <p className="settings-eyebrow">READ-ONLY HARDWARE STATUS</p>
                <h3 id="protection-heading">Protection configuration</h3>
              </div>
              {protectionError && (
                <p className="settings-error" role="alert">
                  Protection status could not be loaded: {protectionError}
                </p>
              )}
              {breakerData.capabilities?.protection_config_remote === false ||
              protectionConfig?.remote_configuration_supported === false ? (
                <p className="settings-hint">
                  Remote protection configuration is unsupported by this controller firmware.
                  Hardware trip settings and remote fault reset are unavailable.
                </p>
              ) : breakerData.capabilities?.protection_config_remote === true &&
                protectionConfig?.remote_configuration_supported === true ? (
                <>
                  <p className="settings-hint">
                    Configuration is available for viewing only. This page does not edit hardware trip limits or reset faults.
                  </p>
                  <dl className="settings-protection__details">
                    <div>
                      <dt>Requested version</dt>
                      <dd>{protectionConfig.requested?.version ?? breakerData.protection_config?.requested_version ?? "None reported"}</dd>
                    </div>
                    <div>
                      <dt>Requested status</dt>
                      <dd>{protectionConfig.requested?.status ?? breakerData.protection_config?.requested_status ?? "None reported"}</dd>
                    </div>
                    <div>
                      <dt>Applied version</dt>
                      <dd>{protectionConfig.applied?.version ?? protectionConfig.applied_version ?? breakerData.protection_config?.applied_version ?? "None reported"}</dd>
                    </div>
                    <div>
                      <dt>Synchronization</dt>
                      <dd>
                        {protectionConfig.in_sync ?? breakerData.protection_config?.in_sync
                          ? "In sync"
                          : protectionConfig.in_sync === false ||
                              breakerData.protection_config?.in_sync === false
                            ? "Not in sync"
                            : "Unknown"}
                      </dd>
                    </div>
                  </dl>
                  {Array.isArray(protectionConfig.history) && protectionConfig.history.length > 0 && (
                    <ul className="settings-protection__history">
                      {protectionConfig.history.slice(0, 10).map((entry, index) => (
                        <li key={entry.version ?? entry.requested_at ?? index}>
                          Version {entry.version ?? "unknown"} · {entry.status || "Status unavailable"}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="settings-hint">
                  Protection configuration support has not been reported. Hardware trip settings and remote reset are unavailable.
                </p>
              )}
            </section>
          )}
        </section>
      </main>
    </div>
  );
}

export default SettingsPage;
