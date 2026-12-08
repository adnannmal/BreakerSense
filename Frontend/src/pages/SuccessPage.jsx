
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import PanelBreakerSelector from "../components/PanelBreakerSelector";
import usePanelHierarchy from "../hooks/usePanelHierarchy";
import { AlertsCenterProvider, AlertsHistory, NotificationBell } from "./AlertsCenter";
import AIInsightsPanel from "./AIInsightsPanel";
import ApplianceLearningPanel from "./ApplianceLearningPanel";
import BreakerEventHistory from "./BreakerEventHistory";
import MeasurementsPanel from "./MeasurementsPanel";
import {
  getBreakerReportedState,
  getBreakerControlTarget,
  getControllerControlSupport,
  isBackendRemoteOnSupported,
  isBreakerControlDisabled,
} from "../utils/breakerControl";
import {
  isSensorFaulted,
  mapBreakerSensors,
} from "../utils/breakerTelemetry";
import "./SuccessPage.css";

const EMPTY_FORM = {
  deviceId: "",
  breakerId: "",
  name: "",
  location: "",
  panelId: "",
  capacity: "",
};

function createSecureId(prefix) {
  if (!window.crypto?.getRandomValues) {
    throw new Error("This browser cannot generate a secure ID. Enter one manually.");
  }
  const bytes = window.crypto.getRandomValues(new Uint8Array(8));
  const suffix = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `${prefix}-${suffix}`;
}

function escapeCppString(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

function createSecretsHeader({
  deviceId,
  apiKey,
  wifiSsid = "",
  wifiPassword = "",
}) {
  const wifiConfigured = wifiSsid.length > 0;
  return [
    "#pragma once",
    "",
    `#define WIFI_SSID "${escapeCppString(wifiConfigured ? wifiSsid : "replace-with-your-wifi-name")}"`,
    `#define WIFI_PASSWORD "${escapeCppString(wifiConfigured ? wifiPassword : "replace-with-your-wifi-password")}"`,
    `#define DEVICE_ID "${escapeCppString(deviceId)}"`,
    `#define DEVICE_API_KEY "${escapeCppString(apiKey)}"`,
    "",
  ].join("\n");
}

function formatNumber(value, digits = 1) {
  if (value === null || value === undefined || value === "") return "--";
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(digits) : "--";
}

function formatDate(value) {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function commandStatusLabel(status) {
  const labels = {
    QUEUED: "Queued",
    DELIVERED: "Delivered to controller",
    APPLIED: "Acknowledged as applied",
    FAILED: "Failed",
    REJECTED: "Rejected by controller",
    EXPIRED: "Expired",
    SUPERSEDED: "Superseded",
  };
  return labels[status] || `Unknown status: ${status || "not reported"}`;
}

function commandStatusDescription(command) {
  switch (command.status) {
    case "QUEUED":
      return "The server accepted the request. The controller has not polled it yet.";
    case "DELIVERED":
      return "The controller polled the request. Firmware acknowledgment is still pending.";
    case "APPLIED":
      return command.reported_output_state === "UNKNOWN"
        ? "The controller acknowledged the request as applied, but reported no output state."
        : `The controller reported its output as ${command.reported_output_state}.`;
    case "FAILED":
      return "The controller reported that it could not apply the request.";
    case "REJECTED":
      return "The controller rejected the request, typically because a local interlock prevented it.";
    case "EXPIRED":
      return "The request expired without a timely firmware acknowledgment.";
    case "SUPERSEDED":
      return "A newer request replaced this pending request.";
    default:
      return "The server returned an unrecognized command status.";
  }
}

function commandAcknowledgmentLabel(source) {
  if (source === "v1_ack") return "Firmware acknowledgment";
  if (source === "legacy_status_report") return "Legacy contactor-state report";
  return "Acknowledgment recorded";
}

function SuccessPage() {
  const hierarchy = usePanelHierarchy();
  const {
    panels,
    breakers: panelBreakers,
    unassignedBreakers,
    allBreakers,
    selectedPanel,
    selectedPanelId,
    selectedBreaker,
    selectedBreakerId,
    selectPanel,
    selectBreaker,
    refreshPanels,
    loadingPanels,
    panelError,
  } = hierarchy;
  const [devices, setDevices] = useState([]);
  const [controllerControlState, setControllerControlState] = useState(null);
  const [selectedBreakerState, setSelectedBreakerState] = useState(null);
  const [breakerCommandsState, setBreakerCommandsState] = useState(null);
  const [commandOperations, setCommandOperations] = useState({});
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCircuitModalOpen, setIsCircuitModalOpen] = useState(false);
  const [isPanelModalOpen, setIsPanelModalOpen] = useState(false);
  const [panelModalMode, setPanelModalMode] = useState("create");
  const [panelNameDraft, setPanelNameDraft] = useState("");
  const [panelLocationDraft, setPanelLocationDraft] = useState("");
  const [panelActionError, setPanelActionError] = useState("");
  const [panelActionMessage, setPanelActionMessage] = useState("");
  const [isSavingPanel, setIsSavingPanel] = useState(false);
  const [circuitForm, setCircuitForm] = useState({
    breakerId: "",
    controllerId: "",
    channelNumber: "",
    name: "",
    location: "",
    ratedCurrent: "",
    panelId: "",
  });
  const [circuitError, setCircuitError] = useState("");
  const [isSavingCircuit, setIsSavingCircuit] = useState(false);
  const [panelMoveError, setPanelMoveError] = useState("");
  const [isMovingPanel, setIsMovingPanel] = useState(false);
  const [setupCredentials, setSetupCredentials] = useState(null);
  const [setupCopyMessage, setSetupCopyMessage] = useState("");
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [revealSetupSecrets, setRevealSetupSecrets] = useState(false);
  const [registrationRecovery, setRegistrationRecovery] = useState(null);
  const [registrationRecoveryError, setRegistrationRecoveryError] = useState("");
  const [isRefreshingRegistration, setIsRefreshingRegistration] = useState(false);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deletingResourceId, setDeletingResourceId] = useState("");
  const [keyRotationError, setKeyRotationError] = useState("");
  const [isRotatingKey, setIsRotatingKey] = useState(false);
  const addBreakerButtonRef = useRef(null);
  const dialogRef = useRef(null);
  const isSavingRef = useRef(isSaving);
  const commandInFlightRef = useRef(new Set());
  const commandListVersionsRef = useRef(new Map());
  const additionalBreakers = panelBreakers.filter(
    (breaker) => !breaker.is_legacy_alias
  );
  const breakerListLoading = loadingPanels;
  const breakerListError = panelError;
  const activeMlBreakerId = selectedBreakerId;
  const activeMlBreaker = selectedBreaker;
  const selectedDeviceId = activeMlBreaker?.controller_id || "";
  const controllerControlData =
    controllerControlState?.controllerId === selectedDeviceId
      ? controllerControlState.data
      : null;
  const controllerControlLoading =
    Boolean(selectedDeviceId) &&
    (controllerControlState?.controllerId !== selectedDeviceId ||
      controllerControlState.loading);
  const controllerControlError =
    controllerControlState?.controllerId === selectedDeviceId
      ? controllerControlState.error
      : "";

  useEffect(() => {
    if (!selectedDeviceId) {
      setControllerControlState(null);
      return undefined;
    }

    let active = true;
    setControllerControlState({
      controllerId: selectedDeviceId,
      data: null,
      loading: true,
      error: "",
    });

    api.getController(selectedDeviceId)
      .then((controllerData) => {
        if (controllerData?.controller_id !== selectedDeviceId) {
          throw new Error("The server returned a different controller than requested.");
        }
        if (active) {
          setControllerControlState({
            controllerId: selectedDeviceId,
            data: controllerData,
            loading: false,
            error: "",
          });
        }
      })
      .catch((error) => {
        if (active) {
          setControllerControlState({
            controllerId: selectedDeviceId,
            data: null,
            loading: false,
            error: error.message,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [selectedDeviceId]);

  const activeMlBreakerLabel = activeMlBreaker
    ? `${activeMlBreaker.name || `Channel ${activeMlBreaker.channel_number}`} · ${activeMlBreaker.controller_name || activeMlBreaker.controller_id} · channel ${activeMlBreaker.channel_number}`
    : "";
  const closeSetupWizard = useCallback(() => {
    if (
      window.confirm(
        "Close setup and discard the one-time API key? You will need to rotate the key to view a new one."
      )
    ) {
      setSetupCredentials(null);
      setSetupCopyMessage("");
      setWifiSsid("");
      setWifiPassword("");
      setRevealSetupSecrets(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadDevices() {
      try {
        const result = await api.getDevices();
        if (!active) return;
        if (!Array.isArray(result)) {
          throw new Error("Unexpected response while loading ESP32 controllers.");
        }
        const list = result;
        setDevices(list);
        setDataError("");
      } catch (err) {
        if (active) setDataError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadDevices();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!activeMlBreakerId) return undefined;

    let active = true;
    let breakerInFlight = false;
    let commandsInFlight = false;

    async function loadSelectedBreaker() {
      if (breakerInFlight) return;
      breakerInFlight = true;
      try {
        const result = await api.getBreaker(activeMlBreakerId);
        if (result?.breaker_id !== activeMlBreakerId || !result.thresholds) {
          throw new Error("Unexpected settings returned for the selected breaker");
        }
        if (active) {
          setSelectedBreakerState({
            breakerId: activeMlBreakerId,
            data: result,
            error: "",
          });
        }
      } catch (error) {
        if (active) {
          setSelectedBreakerState({
            breakerId: activeMlBreakerId,
            data: null,
            error: error.message,
          });
        }
      } finally {
        breakerInFlight = false;
      }
    }

    async function loadBreakerCommands() {
      if (commandsInFlight) return;
      commandsInFlight = true;
      const requestVersion =
        (commandListVersionsRef.current.get(activeMlBreakerId) || 0) + 1;
      commandListVersionsRef.current.set(activeMlBreakerId, requestVersion);
      try {
        const result = await api.getBreakerCommands(activeMlBreakerId);
        if (!Array.isArray(result?.commands)) {
          throw new Error("Unexpected command data returned for the selected breaker.");
        }
        if (
          active &&
          commandListVersionsRef.current.get(activeMlBreakerId) === requestVersion
        ) {
          setBreakerCommandsState({
            breakerId: activeMlBreakerId,
            commands: result.commands,
            error: "",
          });
        }
      } catch (error) {
        if (
          active &&
          commandListVersionsRef.current.get(activeMlBreakerId) === requestVersion
        ) {
          setBreakerCommandsState((current) => ({
            breakerId: activeMlBreakerId,
            commands:
              current?.breakerId === activeMlBreakerId
                ? current.commands
                : [],
            error: error.message,
          }));
        }
      } finally {
        commandsInFlight = false;
      }
    }

    function refreshSelectedBreaker() {
      loadSelectedBreaker();
      loadBreakerCommands();
    }

    refreshSelectedBreaker();
    const interval = setInterval(refreshSelectedBreaker, 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [activeMlBreakerId]);

  useEffect(() => {
    if (!isModalOpen && !isCircuitModalOpen && !isPanelModalOpen && !setupCredentials) {
      return undefined;
    }
    const dialog = dialogRef.current;
    const addBreakerButton = addBreakerButtonRef.current;
    const previouslyFocused = document.activeElement;
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const focusableElements = () =>
      Array.from(dialog?.querySelectorAll(focusableSelector) || []);

    const initialFocus =
      dialog?.querySelector(".setup-wifi-fields input") ||
      dialog?.querySelector('input[autofocus]') ||
      focusableElements()[0];
    initialFocus?.focus();

    function handleDialogKeyDown(event) {
      if (event.key === "Escape") {
        if (!isSavingRef.current) {
          event.preventDefault();
          if (setupCredentials) {
            closeSetupWizard();
          } else if (isPanelModalOpen) {
            setIsPanelModalOpen(false);
          } else if (isCircuitModalOpen) {
            setIsCircuitModalOpen(false);
          } else {
            setIsModalOpen(false);
          }
        }
        return;
      }

      if (event.key !== "Tab" || !dialog) return;
      const elements = focusableElements();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (!first || !last) {
        event.preventDefault();
      } else if (
        event.shiftKey &&
        (document.activeElement === first || !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleDialogKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDialogKeyDown);
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      } else if (addBreakerButton?.isConnected) {
        addBreakerButton.focus();
      }
    };
  }, [
    closeSetupWizard,
    isCircuitModalOpen,
    isModalOpen,
    isPanelModalOpen,
    setupCredentials,
  ]);

  const selectedBreakerData =
    selectedBreakerState?.breakerId === activeMlBreakerId
      ? selectedBreakerState.data
      : null;
  const selectedBreakerCommands =
    breakerCommandsState?.breakerId === activeMlBreakerId
      ? breakerCommandsState.commands || []
      : [];
  const commandListError =
    breakerCommandsState?.breakerId === activeMlBreakerId
      ? breakerCommandsState.error
      : "";
  const commandListLoading =
    Boolean(activeMlBreakerId) &&
    breakerCommandsState?.breakerId !== activeMlBreakerId;
  const commandOperation = commandOperations[activeMlBreakerId] || {};
  const isCommanding = Boolean(commandOperation.isSubmitting);
  const commandError = commandOperation.error || "";
  const selectedBreakerError =
    selectedBreakerState?.breakerId === activeMlBreakerId
      ? selectedBreakerState.error
      : "";
  const selectedBreakerLatest = selectedBreakerData?.latest;
  const sensorStatus = selectedBreakerData?.health?.sensor_status?.toLowerCase();
  const sensorFault = isSensorFaulted(sensorStatus);
  const pendingCommand = selectedBreakerCommands.find(
    (command) => ["QUEUED", "DELIVERED"].includes(command.status)
  );
  const pendingCommandAction = pendingCommand?.action || null;
  const controlSupport = getControllerControlSupport(
    controllerControlData,
    selectedDeviceId,
    activeMlBreaker?.channel_number
  );
  const controllerChannelSupported = controlSupport.channelSupported;
  const controller = devices.find((item) => item.device_id === selectedDeviceId);
  const selectedCapabilities =
    selectedBreakerData?.capabilities || activeMlBreaker?.capabilities || {};
  const remoteOnCapabilitySupported =
    isBackendRemoteOnSupported(selectedCapabilities);
  const reportedBreakerState = getBreakerReportedState(
    selectedBreakerData || activeMlBreaker
  );
  const device = activeMlBreaker
    ? {
        device_id: activeMlBreaker.controller_id,
        nickname: activeMlBreaker.controller_name || controller?.nickname,
        location: controller?.location,
        status: reportedBreakerState,
        requested_status: pendingCommand?.action || null,
        last_seen_at: selectedBreakerData?.health?.controller_last_seen_at,
      }
    : null;
  const selectedBreakerReadingFresh =
    Boolean(selectedBreakerLatest) && selectedBreakerLatest.stale === false;
  const sensorHealthy = sensorStatus === "online";
  const readingFresh =
    selectedBreakerReadingFresh && sensorHealthy && !sensorFault;
  const deviceConnected = selectedBreakerData?.health?.controller_online === true;
  const isDeleting = Boolean(deletingResourceId);
  const isDeletingController = deletingResourceId === selectedDeviceId;
  const normalizedStatus = device?.status?.toUpperCase();
  const statusTone =
    normalizedStatus === "ON"
      ? "on"
      : normalizedStatus === "TRIPPED"
        ? "tripped"
        : normalizedStatus === "OFF"
          ? "off"
          : "unknown";

  const breaker = {
    name: selectedBreakerData?.name || activeMlBreaker?.name || "No breaker selected",
    location: selectedBreakerData?.location || selectedPanel?.name || "Unassigned panel",
    status: device?.status || "Unknown",
    detail: sensorFault
      ? "Meter faulted — readings unavailable"
      : !selectedBreakerLatest
        ? "Waiting for first sensor reading"
        : !selectedBreakerReadingFresh
          ? "Sensor readings are stale"
          : !sensorHealthy
            ? "Measurements received; sensor health is unverified"
            : "Receiving sensor measurements",
    uptime:
      selectedBreakerData?.uptime_pct == null
        ? "--"
      : `${formatNumber(selectedBreakerData.uptime_pct, 2)}%`,
    lastEvent:
      selectedBreakerData?.last_alert?.message ||
      (selectedBreakerData ? "No recent alerts" : "Unavailable"),
  };
  const commandPending = Boolean(pendingCommand);
  const commandTarget = getBreakerControlTarget(
    normalizedStatus,
    pendingCommandAction
  );
  const controlDisabled = isBreakerControlDisabled({
    isCommanding,
    isDeleting,
    pendingCommandAction,
    commandListLoading,
    commandListError,
    hasBreaker: Boolean(device),
    controllerChannelSupported,
    onFirmwareSupported:
      controlSupport.onSupported && remoteOnCapabilitySupported,
    status: normalizedStatus,
    deviceConnected,
    sensorHealthy,
    sensorFault,
    readingFresh,
  });
  const controlDisabledReason = !device
    ? "Select a registered breaker to control it."
    : isDeleting
      ? "Equipment removal is in progress."
      : isCommanding
        ? "Submitting the command to the server."
        : commandTarget === "OFF"
          ? pendingCommandAction === "OFF"
            ? "An OFF request is already pending."
            : pendingCommandAction === "ON"
              ? "Requesting OFF will replace the pending ON request."
              : normalizedStatus === "TRIPPED"
                ? "The breaker is reported tripped. An OFF request will not reset a physical latch."
                : !deviceConnected
                  ? "The controller is offline. An OFF request may remain queued and is not confirmation of switching."
                  : !["ON", "OFF"].includes(normalizedStatus)
                    ? "The reported output state is unknown. An OFF request is not confirmation of switching."
                    : ""
          : controllerControlLoading
            ? "Checking the controller firmware before allowing ON."
            : controllerControlError
              ? `Cannot verify controller firmware: ${controllerControlError}`
          : commandListLoading
            ? "Loading this breaker's command state before allowing ON."
            : commandListError
              ? "Cannot verify pending commands. Refresh command status before requesting ON."
              : !controllerChannelSupported
                ? `Remote switching is unavailable for channel ${activeMlBreaker?.channel_number ?? "unknown"} with this controller.`
                : !remoteOnCapabilitySupported
                  ? "Remote ON is unavailable: the backend does not report this capability as supported."
                  : !controlSupport.onSupported
                  ? `Remote ON is unavailable: controller firmware "${controllerControlData?.firmware_version || "unknown"}" is not verified for this channel.`
                : normalizedStatus === "TRIPPED"
                  ? "A tripped breaker must be inspected and reset before it can be turned on."
                  : normalizedStatus !== "OFF"
                    ? "The breaker has not reported an OFF state."
                    : !deviceConnected
                      ? "The ESP32 controller is offline; turning on is unavailable."
                      : sensorFault
                        ? "The breaker meter is faulted; turning on is unavailable."
                        : !sensorHealthy
                          ? "Sensor health is unverified; turning on is unavailable."
                          : !readingFresh
                            ? "A recent device reading is required before turning on."
                            : "";

  const sensors = mapBreakerSensors(
    selectedBreakerLatest,
    selectedBreakerData?.thresholds,
    selectedBreakerReadingFresh,
    sensorStatus
  );

  function handleFormChange(event) {
    const { name, value } = event.target;
    setFormData((current) => ({ ...current, [name]: value }));
  }

  function handleGenerateDeviceId() {
    try {
      setFormData((current) => ({
        ...current,
        deviceId: createSecureId("esp32"),
      }));
      setFormError("");
    } catch (error) {
      setFormError(error.message);
    }
  }

  function handleGenerateBreakerId() {
    try {
      setFormData((current) => ({
        ...current,
        breakerId: createSecureId("breaker"),
      }));
      setFormError("");
    } catch (error) {
      setFormError(error.message);
    }
  }

  function openControllerSetup() {
    try {
      setFormData({
        ...EMPTY_FORM,
        breakerId: createSecureId("breaker"),
        panelId: selectedPanelId || "",
      });
      setFormError("");
      setIsModalOpen(true);
    } catch (error) {
      setFormError(error.message);
    }
  }

  async function handleAddBreaker(event) {
    event.preventDefault();
    if (isSaving) return;
    if (
      !formData.deviceId.trim() ||
      !formData.breakerId.trim() ||
      !formData.name.trim() ||
      (formData.capacity &&
        (!Number.isFinite(Number(formData.capacity)) ||
          Number(formData.capacity) <= 0))
    ) {
      setFormError(
        "Enter the controller ID, logical breaker ID, and breaker name. If rated current is provided, it must be greater than zero."
      );
      return;
    }

    setFormError("");
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const requestedDeviceId = formData.deviceId.trim();
      const requestedBreakerId = formData.breakerId.trim();
      const requestedPanelId = formData.panelId || null;
      const newDevice = await api.addDevice({
        device_id: requestedDeviceId,
        breaker_id: requestedBreakerId,
        nickname: formData.name.trim(),
        location: formData.location.trim() || null,
        panel_id: requestedPanelId,
        capacity_amps: formData.capacity ? Number(formData.capacity) : null,
      });

      const responseMatchesController =
        newDevice?.device_id === requestedDeviceId;
      const { api_key: returnedApiKey, ...responseDevice } = newDevice || {};
      const apiKey =
        responseMatchesController &&
        typeof returnedApiKey === "string" &&
        returnedApiKey
          ? returnedApiKey
          : "";
      const registeredDevice = responseMatchesController
        ? responseDevice
        : {
            device_id: requestedDeviceId,
            nickname: formData.name.trim(),
            location: formData.location.trim() || null,
          };
      setDevices((current) => [
        ...current.filter((item) => item.device_id !== registeredDevice.device_id),
        registeredDevice,
      ]);
      setSetupCopyMessage("");
      setWifiSsid("");
      setWifiPassword("");
      setRevealSetupSecrets(false);
      setRegistrationRecoveryError("");
      if (apiKey) {
        setRegistrationRecovery(null);
        setSetupCredentials({
          deviceId: requestedDeviceId,
          apiKey,
        });
      } else {
        setSetupCredentials(null);
        setRegistrationRecovery({
          deviceId: requestedDeviceId,
          controllerVerified: false,
          message: responseMatchesController
            ? "Controller registration succeeded, but its one-time API key was not returned. Do not register it again. Refresh the device list, then generate a recovery key to continue setup."
            : "The registration request succeeded, but its response did not confirm the requested controller ID. Do not register it again. Refresh the device list before continuing setup.",
        });
      }
      setFormData({ ...EMPTY_FORM });
      setIsModalOpen(false);
      setDataError("");

      if (!apiKey) {
        try {
          const refreshedDevices = await api.getDevices();
          if (!Array.isArray(refreshedDevices)) {
            throw new Error("Unexpected response while refreshing ESP32 controllers.");
          }
          const controllerFound = refreshedDevices.some(
            (item) => item.device_id === requestedDeviceId
          );
          setRegistrationRecovery((current) =>
            current?.deviceId === requestedDeviceId
              ? { ...current, controllerVerified: controllerFound }
              : current
          );
          setDevices((current) => {
            if (controllerFound) return refreshedDevices;
            const registeredFallback = current.find(
              (item) => item.device_id === requestedDeviceId
            );
            return registeredFallback
              ? [...refreshedDevices, registeredFallback]
              : refreshedDevices;
          });
          if (!controllerFound) {
            setRegistrationRecoveryError(
              "The controller is not present in the refreshed list. Do not submit another registration; verify the controller record before key recovery."
            );
          }
        } catch (refreshError) {
          setRegistrationRecoveryError(
            `The controller was registered, but its list could not be refreshed: ${refreshError.message}`
          );
        }
      }

      try {
        await refreshPanels({
          panelId: requestedPanelId,
          breakerId:
            responseMatchesController && newDevice.channel_1_breaker_id
              ? newDevice.channel_1_breaker_id
              : requestedBreakerId,
        });
      } catch (refreshError) {
        if (apiKey) {
          setSetupCopyMessage(
            `Controller registered and setup key is ready, but the breaker list could not refresh: ${refreshError.message}`
          );
        } else {
          setRegistrationRecoveryError((current) =>
            current
              ? `${current} Panel and breaker selection could not be refreshed: ${refreshError.message}`
              : `Panel and breaker selection could not be refreshed: ${refreshError.message}`
          );
        }
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }

  function firstFreeChannel(controllerId) {
    return [1, 2, 3, 4, 5, 6, 7, 8].find(
      (channelNumber) =>
        !allBreakers.some(
          (breaker) =>
            breaker.controller_id === controllerId &&
            breaker.channel_number === channelNumber
        )
    ) || "";
  }

  function openCircuitForm() {
    if (devices.length === 0) return;
    const controllerId = selectedDeviceId || devices[0].device_id;
    try {
      setCircuitForm({
        breakerId: createSecureId("breaker"),
        controllerId,
        channelNumber: String(firstFreeChannel(controllerId) || ""),
        name: "",
        location: "",
        ratedCurrent: "",
        panelId: selectedPanelId || "",
      });
      setCircuitError("");
      setIsCircuitModalOpen(true);
    } catch (error) {
      setCircuitError(error.message);
      setIsCircuitModalOpen(true);
    }
  }

  function handleCircuitFormChange(event) {
    const { name, value } = event.target;
    setCircuitForm((current) => {
      const next = { ...current, [name]: value };
      if (name === "controllerId") {
        next.channelNumber = String(firstFreeChannel(value) || "");
      }
      return next;
    });
  }

  async function handleAddLogicalBreaker(event) {
    event.preventDefault();
    if (isSavingCircuit) return;
    const channelNumber = Number(circuitForm.channelNumber);
    const ratedCurrent = circuitForm.ratedCurrent.trim();
    if (
      !circuitForm.breakerId.trim() ||
      !circuitForm.controllerId ||
      !Number.isInteger(channelNumber) ||
      channelNumber < 1 ||
      channelNumber > 8 ||
      !circuitForm.name.trim() ||
      (ratedCurrent && (!Number.isFinite(Number(ratedCurrent)) || Number(ratedCurrent) <= 0))
    ) {
      setCircuitError("Choose a controller and unused channel, enter a unique breaker ID and name, and provide a positive rated current if set.");
      return;
    }
    if (
      allBreakers.some(
        (breaker) =>
          breaker.controller_id === circuitForm.controllerId &&
          breaker.channel_number === channelNumber
      )
    ) {
      setCircuitError("That controller channel is already assigned. Refresh the list and choose a free channel.");
      return;
    }

    setCircuitError("");
    setIsSavingCircuit(true);
    try {
      const created = await api.addLogicalBreaker(circuitForm.controllerId, {
        breaker_id: circuitForm.breakerId.trim(),
        channel_number: channelNumber,
        panel_id: circuitForm.panelId || null,
        name: circuitForm.name.trim(),
        location: circuitForm.location.trim() || null,
        rated_current_a: ratedCurrent ? Number(ratedCurrent) : null,
      });
      if (created?.controller_id !== circuitForm.controllerId) {
        throw new Error("The server returned a breaker for a different controller.");
      }
      await refreshPanels({
        panelId: circuitForm.panelId || null,
        breakerId: created.breaker_id,
      });
      setIsCircuitModalOpen(false);
    } catch (error) {
      setCircuitError(error.message);
    } finally {
      setIsSavingCircuit(false);
    }
  }

  async function handleDeleteBreaker() {
    const selectedDevice = devices.find(
      (item) => item.device_id === selectedDeviceId
    );
    if (!selectedDevice || deletingResourceId) return;

    const deviceName = selectedDevice.nickname || selectedDevice.device_id;
    const confirmed = window.confirm(
      `Remove ESP32 controller "${deviceName}" and all of its logical breakers? This permanently removes the controller, all attached breakers, their readings and history, alerts, and commands. The controller's device API key stops working immediately. Labeled ML recordings are retained. This does not de-energize the circuit; make sure it has been safely isolated before continuing.`
    );
    if (!confirmed) return;

    setDeleteError("");
    setDeletingResourceId(selectedDevice.device_id);
    try {
      await api.deleteDevice(selectedDevice.device_id);
      const remainingDevices = devices.filter(
        (item) => item.device_id !== selectedDevice.device_id
      );
      setDevices(remainingDevices);
      setSelectedBreakerState(null);
      setDataError("");
      setSetupCredentials((current) =>
        current?.deviceId === selectedDevice.device_id ? null : current
      );

      try {
        const refreshedDevices = await api.getDevices();
        if (!Array.isArray(refreshedDevices)) {
          throw new Error("Unexpected response while refreshing controllers");
        }
        const validDevices = refreshedDevices.filter(
          (item) => item.device_id !== selectedDevice.device_id
        );
        setDevices(validDevices);
        await refreshPanels();
      } catch (refreshError) {
        setDeleteError(
          `Controller removed successfully, but the remaining controller list could not be refreshed. Reload the page. ${refreshError.message}`
        );
      }
    } catch (err) {
      setDeleteError(`Could not remove controller: ${err.message}`);
    } finally {
      setDeletingResourceId("");
    }
  }

  async function handleDeleteLogicalBreaker(breaker) {
    if (deletingResourceId) return;
    const controller = devices.find(
      (item) => item.device_id === breaker.controller_id
    );
    const controllerName =
      controller?.nickname || breaker.controller_id || "the ESP32 controller";
    const breakerName = breaker.name || `Channel ${breaker.channel_number}`;
    const confirmed = window.confirm(
      `Delete circuit "${breakerName}" (channel ${breaker.channel_number}) from "${controllerName}"? This permanently removes this circuit and its readings, history, alerts, and commands. The ESP32 controller and its other circuits will remain. This does not de-energize the circuit; make sure it has been safely isolated before continuing.`
    );
    if (!confirmed) return;

    setDeleteError("");
    setDeletingResourceId(breaker.breaker_id);
    try {
      await api.deleteBreaker(breaker.breaker_id);
      try {
        await refreshPanels({
          panelId: selectedPanelId,
          breakerId: activeMlBreakerId === breaker.breaker_id
            ? null
            : activeMlBreakerId,
        });
        setSelectedBreakerState(null);
      } catch (refreshError) {
        setDeleteError(
          `Circuit deleted successfully, but the circuit list could not be refreshed. Reload the page. ${refreshError.message}`
        );
      }
    } catch (err) {
      setDeleteError(`Could not delete circuit: ${err.message}`);
    } finally {
      setDeletingResourceId("");
    }
  }

  function openPanelEditor(mode) {
    setPanelModalMode(mode);
    setPanelNameDraft(mode === "rename" ? selectedPanel?.name || "" : "");
    setPanelLocationDraft(mode === "rename" ? selectedPanel?.location || "" : "");
    setPanelActionError("");
    setPanelActionMessage("");
    setIsPanelModalOpen(true);
  }

  async function handleSavePanel(event) {
    event.preventDefault();
    if (isSavingPanel) return;
    const name = panelNameDraft.trim();
    const location = panelLocationDraft.trim();
    if (!name || name.length > 100 || location.length > 100) {
      setPanelActionError("Enter a panel name and keep the name and location within 100 characters.");
      return;
    }

    setPanelActionError("");
    setIsSavingPanel(true);
    try {
      if (panelModalMode === "rename") {
        await api.updatePanel(selectedPanelId, {
          name,
          location: location || null,
        });
        await refreshPanels();
      } else {
        const created = await api.createPanel({
          name,
          location: location || null,
        });
        await refreshPanels({ panelId: created.panel_id, breakerId: "" });
      }
      setIsPanelModalOpen(false);
    } catch (error) {
      setPanelActionError(error.message);
    } finally {
      setIsSavingPanel(false);
    }
  }

  async function handleDeletePanel() {
    if (!selectedPanel || isSavingPanel) return;
    const count = selectedPanel.breakers.length;
    const confirmed = window.confirm(
      `Delete panel "${selectedPanel.name}"? Its ${count} breaker assignment${count === 1 ? "" : "s"} will become unassigned. Breakers, controller/channel mappings, readings, alerts, and history will remain.`
    );
    if (!confirmed) return;

    setPanelActionError("");
    setPanelActionMessage("");
    setIsSavingPanel(true);
    try {
      const result = await api.deletePanel(selectedPanel.panel_id);
      await refreshPanels({ panelId: null, breakerId: null });
      setPanelActionMessage(
        `Panel deleted. ${result.breakers_unassigned.length} breaker assignment(s) are now unassigned; their data was kept.`
      );
    } catch (error) {
      setPanelActionError(error.message);
    } finally {
      setIsSavingPanel(false);
    }
  }

  async function handleMoveBreaker(event) {
    const targetPanelId = event.target.value === "__unassigned__"
      ? ""
      : event.target.value;
    if (!activeMlBreakerId || isMovingPanel || targetPanelId === selectedPanelId) return;
    const targetPanel = panels.find((panel) => panel.panel_id === targetPanelId);
    const targetName = targetPanel?.name || "Unassigned breakers";
    const confirmed = window.confirm(
      `Move "${activeMlBreaker?.name || activeMlBreakerId}" to ${targetName}? This changes only the saved panel grouping; it does not change ESP32 controller/channel wiring or switch the circuit.`
    );
    if (!confirmed) return;

    setPanelMoveError("");
    setIsMovingPanel(true);
    try {
      const updated = await api.updateBreaker(activeMlBreakerId, {
        panel_id: targetPanelId || null,
      });
      if (updated?.breaker_id !== activeMlBreakerId) {
        throw new Error("The server did not confirm the selected breaker assignment.");
      }
      await refreshPanels({
        panelId: targetPanelId || null,
        breakerId: activeMlBreakerId,
      });
    } catch (error) {
      setPanelMoveError(error.message);
    } finally {
      setIsMovingPanel(false);
    }
  }

  async function handleToggleBreaker() {
    const breakerId = activeMlBreakerId;
    if (
      controlDisabled ||
      !breakerId ||
      commandInFlightRef.current.has(breakerId)
    ) return;

    const targetStatus = commandTarget;
    if (
      targetStatus === "ON" &&
      !window.confirm(
        "Turn on this breaker? This will energize the connected circuit. Confirm that the circuit and connected equipment are safe to energize."
      )
    ) {
      return;
    }

    commandInFlightRef.current.add(breakerId);
    setCommandOperations((current) => ({
      ...current,
      [breakerId]: { isSubmitting: true, error: "" },
    }));
    try {
      const command = await api.commandBreaker(breakerId, targetStatus);
      if (
        command?.breaker_id !== breakerId ||
        command?.action !== targetStatus ||
        typeof command.command_id !== "string" ||
        typeof command.status !== "string"
      ) {
        throw new Error("The server did not confirm the requested breaker command.");
      }
      commandListVersionsRef.current.set(
        breakerId,
        (commandListVersionsRef.current.get(breakerId) || 0) + 1
      );
      setBreakerCommandsState((current) => ({
        breakerId,
        commands: [
          command,
          ...(current?.breakerId === breakerId ? current.commands || [] : [])
            .filter((item) => item.command_id !== command.command_id),
        ],
        error: current?.breakerId === breakerId ? current.error : "",
      }));
    } catch (error) {
      setCommandOperations((current) => ({
        ...current,
        [breakerId]: { isSubmitting: false, error: error.message },
      }));
    } finally {
      commandInFlightRef.current.delete(breakerId);
      setCommandOperations((current) => ({
        ...current,
        [breakerId]: {
          ...(current[breakerId] || {}),
          isSubmitting: false,
        },
      }));
    }
  }

  async function copyFirmwareConfig() {
    if (!wifiSsid) {
      setSetupCopyMessage("Enter the ESP32's Wi-Fi network name first.");
      return;
    }
    const config = createSecretsHeader({
      ...setupCredentials,
      wifiSsid,
      wifiPassword,
    });
    if (!navigator.clipboard?.writeText) {
      setSetupCopyMessage(
        "Clipboard access is unavailable. Reveal the private values, then select and copy the code below."
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(config);
      setSetupCopyMessage("Firmware configuration copied.");
    } catch (error) {
      setSetupCopyMessage(
        `Could not copy configuration: ${error.message || "clipboard access was denied"}`
      );
    }
  }

  async function handleRefreshRegistrationList() {
    if (!registrationRecovery || isRefreshingRegistration) return;
    setRegistrationRecoveryError("");
    setIsRefreshingRegistration(true);
    try {
      const refreshedDevices = await api.getDevices();
      if (!Array.isArray(refreshedDevices)) {
        throw new Error("Unexpected response while refreshing ESP32 controllers.");
      }
      const controllerFound = refreshedDevices.some(
        (item) => item.device_id === registrationRecovery.deviceId
      );
      setDevices((current) => {
        if (controllerFound) return refreshedDevices;
        const registeredFallback = current.find(
          (item) => item.device_id === registrationRecovery.deviceId
        );
        return registeredFallback
          ? [...refreshedDevices, registeredFallback]
          : refreshedDevices;
      });
      setRegistrationRecovery((current) =>
        current?.deviceId === registrationRecovery.deviceId
          ? { ...current, controllerVerified: controllerFound }
          : current
      );
      if (!controllerFound) {
        setRegistrationRecoveryError(
          "The controller is not present in the refreshed list. Do not submit another registration; verify the controller record before key recovery."
        );
      }
    } catch (error) {
      setRegistrationRecoveryError(
        `Could not refresh the ESP32 controller list: ${error.message}`
      );
    } finally {
      setIsRefreshingRegistration(false);
    }
  }

  async function handleRotateDeviceKey(targetDeviceId = selectedDeviceId) {
    if (!targetDeviceId || isRotatingKey) return;
    const targetController =
      devices.find((item) => item.device_id === targetDeviceId) || {};
    const targetName =
      targetController.nickname || targetDeviceId;
    const confirmed = window.confirm(
      `Rotate the API key for ESP32 controller "${targetName}"? Its previous key will stop working immediately for this controller and all its channels until you update and upload Firmware/include/secrets.h. Breaker assignments and stored history are not deleted.`
    );
    if (!confirmed) return;

    setKeyRotationError("");
    setRegistrationRecoveryError("");
    setIsRotatingKey(true);
    try {
      const result = await api.rotateDeviceKey(targetDeviceId);
      if (
        result?.device_id !== targetDeviceId ||
        typeof result.api_key !== "string" ||
        !result.api_key
      ) {
        throw new Error(
          "The server did not return a usable new API key. The controller key may have changed; do not assume the previous firmware key still works. Confirm the controller status before retrying."
        );
      }
      setDevices((current) =>
        current.some((item) => item.device_id === result.device_id)
          ? current.map((item) =>
              item.device_id === result.device_id
                ? { ...item, last_seen_at: null }
                : item
            )
          : [...current, { device_id: result.device_id, last_seen_at: null }]
      );
      if (targetDeviceId === selectedDeviceId) {
        setSelectedBreakerState(null);
      }
      setSetupCopyMessage("");
      setWifiSsid("");
      setWifiPassword("");
      setRevealSetupSecrets(false);
      setRegistrationRecovery(null);
      setRegistrationRecoveryError("");
      setSetupCredentials({
        deviceId: result.device_id,
        apiKey: result.api_key,
      });
    } catch (err) {
      if (registrationRecovery?.deviceId === targetDeviceId) {
        setRegistrationRecoveryError(err.message);
      } else {
        setKeyRotationError(err.message);
      }
    } finally {
      setIsRotatingKey(false);
    }
  }

  return (
    <AlertsCenterProvider>
    <div className="dashboard-page">
      {loading && <p>Loading registered breakers...</p>}
      {dataError && (
        <p role="alert" style={{ color: "#b42318", marginBottom: 16 }}>
          Backend error: {dataError}
        </p>
      )}
      {registrationRecovery && (
        <section
          className="setup-recovery-banner"
          aria-labelledby="setup-recovery-heading"
          role="status"
          aria-live="polite"
        >
          <div>
            <h2 id="setup-recovery-heading">Controller registered; setup key needs recovery</h2>
            <p>{registrationRecovery.message}</p>
            {registrationRecoveryError && (
              <p className="setup-recovery-banner__error" role="alert">
                {registrationRecoveryError}
              </p>
            )}
          </div>
          <div className="setup-recovery-banner__actions">
            <button
              className="channel-edit-button"
              type="button"
              onClick={handleRefreshRegistrationList}
              disabled={isSaving || isRefreshingRegistration}
            >
              {isRefreshingRegistration ? "Refreshing list..." : "Refresh device list"}
            </button>
            <button
              className="submit-button"
              type="button"
              onClick={() => handleRotateDeviceKey(registrationRecovery.deviceId)}
              disabled={
                isSaving ||
                isRotatingKey ||
                isRefreshingRegistration ||
                !registrationRecovery.controllerVerified
              }
            >
              {isRotatingKey ? "Generating recovery key..." : "Generate recovery key"}
            </button>
          </div>
        </section>
      )}
      {setupCredentials && (
        <div className="modal-backdrop setup-backdrop" role="presentation">
          <div
            className="breaker-modal provisioning-modal"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="setup-heading"
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">ESP32 setup</p>
                <h2 id="setup-heading">Configure and verify your device</h2>
              </div>
              <button
                className="modal-close"
                type="button"
                aria-label="Close setup and discard the one-time API key"
                onClick={closeSetupWizard}
              >
                ×
              </button>
            </div>
            <p className="setup-warning">
              The device API key is issued once. Wi-Fi credentials remain in this page's
              temporary memory; they are not sent to BreakerSense or saved in browser storage.
              Private values are redacted until you reveal them. Copying includes the real
              values, so paste only into the ignored firmware config file.
            </p>
            <ol className="setup-steps">
              <li>Save the generated file as <code>Firmware/include/secrets.h</code>.</li>
              <li>Build and upload the <code>esp32dev</code> firmware; open its serial monitor at 9600 baud.</li>
              <li>Wait for an authenticated device contact below. The dashboard checks automatically.</li>
            </ol>
            <div className="setup-wifi-fields">
              <label>
                Wi-Fi network name
                <input
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={wifiSsid}
                  onChange={(event) => {
                    setWifiSsid(event.target.value);
                    setSetupCopyMessage("");
                  }}
                  placeholder="Network name"
                />
              </label>
              <label>
                Wi-Fi password
                <input
                  autoComplete="off"
                  type="password"
                  value={wifiPassword}
                  onChange={(event) => {
                    setWifiPassword(event.target.value);
                    setSetupCopyMessage("");
                  }}
                  placeholder="Password"
                />
                <span className="form-hint">Leave blank for an open Wi-Fi network.</span>
              </label>
            </div>
            <div className="firmware-config-heading">
              <strong>Firmware config</strong>
              <button
                className="channel-edit-button"
                type="button"
                aria-expanded={revealSetupSecrets}
                aria-controls="firmware-config"
                onClick={() => setRevealSetupSecrets((shown) => !shown)}
              >
                {revealSetupSecrets ? "Hide private values" : "Reveal private values"}
              </button>
            </div>
            <pre className="firmware-config" id="firmware-config"><code>{createSecretsHeader({
              ...setupCredentials,
              apiKey: revealSetupSecrets
                ? setupCredentials.apiKey
                : "[hidden - reveal to view]",
              wifiSsid: revealSetupSecrets
                ? wifiSsid
                : wifiSsid
                  ? "[hidden - reveal to view]"
                  : "",
              wifiPassword: revealSetupSecrets
                ? wifiPassword
                : wifiPassword
                  ? "[hidden - reveal to view]"
                  : "",
            })}</code></pre>
            <p className="form-hint setup-secret-instructions">
              Save as <code>Firmware/include/secrets.h</code>. This exact file is ignored by Git.
              Never commit or share it. The copy button includes the real values even while they
              are hidden here.
            </p>
            <div className="setup-copy-row">
              <button
                className="submit-button"
                type="button"
                onClick={copyFirmwareConfig}
                disabled={!wifiSsid}
              >
                Copy firmware config
              </button>
              <span role="status" aria-live="polite">{setupCopyMessage}</span>
            </div>
            <div className={`setup-connection ${deviceConnected && selectedDeviceId === setupCredentials.deviceId ? "setup-connection--connected" : ""}`}>
              <span
                className="connection-dot"
                aria-hidden="true"
              />
              <div role="status" aria-live="polite">
                <strong>
                  {dataError || selectedBreakerError
                    ? "Unable to verify authenticated contact"
                    : deviceConnected && selectedDeviceId === setupCredentials.deviceId
                      ? "Connection verified"
                      : selectedDeviceId === setupCredentials.deviceId
                        ? "Waiting for ESP32"
                        : "Select this controller's breaker to verify"}
                </strong>
                <p>
                  {dataError || selectedBreakerError
                    ? "The dashboard could not reach the backend, so contact status is unknown; this does not prove that the ESP32 is offline."
                    : deviceConnected && selectedDeviceId === setupCredentials.deviceId
                      ? "The backend received an authenticated device message."
                      : selectedDeviceId === setupCredentials.deviceId
                        ? "After upload, the ESP32 should report within a few seconds. Check Wi-Fi, device credentials, and the serial monitor if it stays offline."
                        : "Select a logical breaker assigned to this ESP32 controller to check its authenticated contact."}
                </p>
              </div>
              <span className="muted-text">
                Last authenticated contact: {
                  dataError || selectedBreakerError
                    ? "Unavailable"
                    : selectedDeviceId === setupCredentials.deviceId
                      ? formatDate(device?.last_seen_at)
                      : "Select this controller's breaker"
                }
              </span>
            </div>
            <div className="modal-actions">
              <button className="submit-button" type="button" onClick={() => {
                setSetupCredentials(null);
                setSetupCopyMessage("");
                setWifiSsid("");
                setWifiPassword("");
                setRevealSetupSecrets(false);
              }}>
                I saved the firmware config
              </button>
            </div>
          </div>
        </div>
      )}
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">BreakerSense / Operations</p>
          <h1>System overview</h1>
        </div>
        <div className="dashboard-header__actions">
          <NotificationBell selectedBreakerId={activeMlBreakerId} />
          <button
            className="add-breaker-button"
            type="button"
            onClick={() => openPanelEditor("create")}
            disabled={loadingPanels}
          >
            <span aria-hidden="true">+</span>
            Add panel
          </button>
          <button
            ref={addBreakerButtonRef}
            className="add-breaker-button"
            type="button"
            onClick={openControllerSetup}
            disabled={loading || loadingPanels}
          >
            <span aria-hidden="true">+</span>
            Add ESP32 controller
          </button>
          <button
            className="add-breaker-button"
            type="button"
            onClick={openCircuitForm}
            disabled={loading || loadingPanels || devices.length === 0}
          >
            <span aria-hidden="true">+</span>
            Add logical breaker
          </button>
          <div className="connection-status">
            <span
              className="connection-dot"
              aria-hidden="true"
              style={{ backgroundColor: deviceConnected ? "#1e3a5f" : "#94a3b8" }}
            />
            <span role="status" aria-live="polite">
              {loading || loadingPanels
                ? "Checking device status"
                : dataError || breakerListError
                ? "Status unavailable"
                : deviceConnected
                  ? "Connected"
                  : "Waiting for device"}
            </span>
            <span className="updated-time">
              Last contact {
                loading || loadingPanels || dataError || breakerListError
                  ? "Unavailable"
                  : formatDate(device?.last_seen_at)
              }
            </span>
          </div>
          <div
            className="power-source-status"
            role="status"
            aria-label="Power source unknown; the firmware and backend do not report source status."
          >
            <span className="power-source-status__label">Power source</span>
            <strong>Unknown</strong>
            <span>Not reported by firmware/backend</span>
          </div>
        </div>
      </header>

      <main className="dashboard-content">
        {!loading && !dataError && !breakerListError && !activeMlBreakerId && (
          <section className="setup-empty-state" aria-labelledby="setup-empty-heading">
            <div>
              <p className="eyebrow">GET STARTED</p>
              <h2 id="setup-empty-heading">
                {devices.length === 0
                  ? "Connect your first ESP32 controller"
                  : "Choose or add a breaker"}
              </h2>
              <p className="muted-text">
                {devices.length === 0
                  ? "Create a panel to organize your circuits, then register an ESP32 controller to add its first logical breaker."
                  : "Select a breaker above or add a logical breaker to start monitoring live measurements."}
              </p>
            </div>
            <div className="setup-empty-state__actions">
              <button
                className="add-breaker-button"
                type="button"
                onClick={() => openPanelEditor("create")}
                disabled={loadingPanels}
              >
                Add panel
              </button>
              {devices.length === 0 ? (
                <button
                  className="submit-button"
                  type="button"
                  onClick={openControllerSetup}
                  disabled={loading || loadingPanels}
                >
                  Connect ESP32 controller
                </button>
              ) : (
                <button
                  className="submit-button"
                  type="button"
                  onClick={openCircuitForm}
                  disabled={loadingPanels}
                >
                  Add logical breaker
                </button>
              )}
            </div>
          </section>
        )}
        <section className="panel-hierarchy" aria-labelledby="panel-hierarchy-heading">
          <div className="section-title-row">
            <div>
              <p className="eyebrow">Organization</p>
              <h2 id="panel-hierarchy-heading">Panel → Breaker</h2>
              <p className="muted-text">
                Breaker identity, ESP32 controller, and physical channel are separate assignments.
              </p>
            </div>
            <div className="panel-hierarchy-actions">
              {selectedPanel && (
                <>
                  <button
                    className="channel-edit-button"
                    type="button"
                    onClick={() => openPanelEditor("rename")}
                    disabled={isSavingPanel}
                  >
                    Rename panel
                  </button>
                  <button
                    className="delete-breaker-button"
                    type="button"
                    onClick={handleDeletePanel}
                    disabled={isSavingPanel}
                  >
                    Delete panel
                  </button>
                </>
              )}
            </div>
          </div>
          {breakerListLoading && (
            <p className="breaker-list-message" role="status">Loading panels and breakers...</p>
          )}
          {breakerListError && (
            <p className="delete-breaker-error" role="alert">
              Could not load the panel hierarchy: {breakerListError}
            </p>
          )}
          {!breakerListLoading && !breakerListError && (
            <PanelBreakerSelector
              panels={panels}
              breakers={panelBreakers}
              selectedPanelId={selectedPanelId}
              selectedBreakerId={activeMlBreakerId}
              onPanelChange={(value) => {
                selectPanel(value);
                setSelectedBreakerState(null);
                setDeleteError("");
              }}
              onBreakerChange={(value) => {
                selectBreaker(value);
                setSelectedBreakerState(null);
                setDeleteError("");
              }}
            />
          )}
          {!loadingPanels && selectedPanel && panelBreakers.length === 0 && (
            <p className="breaker-list-message">
              This panel is empty. Add a logical breaker or move an existing one here.
            </p>
          )}
          {!loadingPanels &&
            !breakerListError &&
            !selectedPanel &&
            unassignedBreakers.length > 0 && (
            <p className="breaker-list-message">
              These breakers are not assigned to a panel yet. Create a panel and move them when their physical grouping is confirmed.
            </p>
          )}
          {activeMlBreaker && (
            <div className="panel-breaker-assignment">
              <span>
                {activeMlBreaker.controller_name || activeMlBreaker.controller_id} · physical channel{" "}
                {activeMlBreaker.channel_number}
              </span>
              <label>
                Move selected breaker to
                <select
                  value=""
                  onChange={handleMoveBreaker}
                  disabled={isMovingPanel}
                >
                  <option value="">Choose a destination</option>
                  {selectedPanelId && (
                    <option value="__unassigned__">Unassigned breakers</option>
                  )}
                  {panels
                    .filter((panel) => panel.panel_id !== selectedPanelId)
                    .map((panel) => (
                      <option key={panel.panel_id} value={panel.panel_id}>
                        {panel.name}
                      </option>
                    ))}
                </select>
              </label>
              {isMovingPanel && <span role="status">Moving assignment...</span>}
            </div>
          )}
          {panelMoveError && <p className="delete-breaker-error" role="alert">{panelMoveError}</p>}
          {panelActionError && <p className="delete-breaker-error" role="alert">{panelActionError}</p>}
          {panelActionMessage && <p className="breaker-list-message" role="status">{panelActionMessage}</p>}
        </section>

        <section className="breaker-card" aria-labelledby="breaker-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Circuit breaker status</p>
              <h2 id="breaker-heading">{breaker.name}</h2>
              <p className="muted-text">{breaker.location}</p>
            </div>
            <div className="breaker-card__actions">
              <span className={`status-pill status-pill--${statusTone}`}>
                <span className="status-dot" aria-hidden="true" />
                {breaker.status}
              </span>
              {selectedDeviceId && (
                <button
                  className="device-setup-button"
                  type="button"
                  onClick={handleRotateDeviceKey}
                  disabled={isRotatingKey}
                >
                  {isRotatingKey ? "Rotating key..." : "Reconfigure ESP32"}
                </button>
              )}
              {selectedDeviceId && (
                <button
                  className="delete-breaker-button"
                  type="button"
                  onClick={handleDeleteBreaker}
                  disabled={isDeleting}
                >
                  {isDeletingController ? "Removing controller..." : "Remove controller"}
                </button>
              )}
            </div>
          </div>
          {keyRotationError && (
            <p className="delete-breaker-error" role="alert">
              Could not reconfigure ESP32: {keyRotationError}
            </p>
          )}
          <div className="breaker-channel">
            <div>
              <span className="metric-label">Logical breaker ID</span>
              <strong>{activeMlBreakerId || "No breaker selected"}</strong>
            </div>
            <span className="muted-text">
              {activeMlBreaker
                ? `${activeMlBreaker.controller_name || activeMlBreaker.controller_id} · channel ${activeMlBreaker.channel_number}`
                : "Select or create a logical breaker"}
            </span>
          </div>
          <div className="breaker-control">
            <div className="breaker-control__copy">
              <strong>Remote switching request</strong>
              <p>
                {controlDisabledReason ||
                  `The breaker is reported ${normalizedStatus?.toLowerCase() || "unknown"}.`}
              </p>
            </div>
            <button
              className={`control-breaker-button control-breaker-button--${commandTarget.toLowerCase()}`}
              type="button"
              onClick={handleToggleBreaker}
              disabled={controlDisabled}
              aria-label={
                pendingCommandAction === "ON"
                  ? "Cancel pending ON request by requesting OFF"
                  : `Request breaker ${commandTarget}`
              }
            >
              {isCommanding
                ? "Sending..."
                : pendingCommandAction === "ON" && commandTarget === "OFF"
                  ? "Cancel pending ON · Request OFF"
                  : pendingCommandAction === "OFF"
                    ? `${commandStatusLabel(pendingCommand.status)}...`
                    : `Request ${commandTarget}`}
            </button>
          </div>
          {commandPending && (
            <p className="command-breaker-notice" role="status" aria-live="polite">
              {commandStatusLabel(pendingCommand.status)}:{" "}
              {pendingCommand.action} requested.
              {pendingCommand.expires_at &&
                ` Server deadline: ${formatDate(pendingCommand.expires_at)}.`}
            </p>
          )}
          {commandError && (
            <p className="delete-breaker-error" role="alert">
              Could not queue the command: {commandError}
            </p>
          )}
          <p className="command-safety-notice">
            A queued command is not proof of switching. “Applied” means the
            controller reported its output state; physical contactor position
            is not independently verified. Remote control does not replace the
            mechanical breaker or local disconnect.
          </p>
          {selectedBreakerData && (
            <dl className="breaker-state-details" aria-label="Reported breaker state details">
              <div>
                <dt>Control state</dt>
                <dd>{selectedBreakerData.control_status?.state || "UNKNOWN"}</dd>
              </div>
              <div>
                <dt>Fault status</dt>
                <dd>
                  {["CLEAR", "TRIPPED"].includes(selectedBreakerData.control_status?.fault_status)
                    ? selectedBreakerData.control_status.fault_status
                    : "Unknown / not reported"}
                </dd>
              </div>
              <div>
                <dt>Fault status source</dt>
                <dd>
                  {selectedBreakerData.control_status?.fault_status_source
                    ? selectedBreakerData.control_status.fault_status_source
                    : "Unknown / not reported"}
                </dd>
              </div>
              <div>
                <dt>Latch state</dt>
                <dd>
                  {selectedBreakerData.control_status?.latched === true
                    ? "Latched"
                    : selectedBreakerData.control_status?.latched === false
                      ? "Firmware reports not latched"
                      : "Unknown / not reported"}
                </dd>
              </div>
              <div>
                <dt>Reported output</dt>
                <dd>{selectedBreakerData.reported_contactor_state || "Unknown / not reported"}</dd>
              </div>
              <div>
                <dt>Physical feedback</dt>
                <dd>{selectedBreakerData.physical_feedback_state || "Unknown / not reported"}</dd>
              </div>
              {selectedBreakerData.control_status?.fault_code && (
                <div>
                  <dt>Fault code</dt>
                  <dd>{selectedBreakerData.control_status.fault_code}</dd>
                </div>
              )}
              {selectedBreakerData.control_status?.reset_required != null && (
                <div>
                  <dt>Reset requirement</dt>
                  <dd>
                    {selectedBreakerData.control_status.reset_required
                      ? "Reported as required"
                      : "Firmware reports not required"}
                  </dd>
                </div>
              )}
              <div>
                <dt>Remote fault reset</dt>
                <dd>
                  {selectedCapabilities.remote_fault_reset === true
                    ? "Supported"
                    : selectedCapabilities.remote_fault_reset === false
                      ? "Unavailable"
                      : "Unknown / not reported"}
                </dd>
              </div>
              <div>
                <dt>Local arming</dt>
                <dd>
                  {selectedCapabilities.local_arming_required === true
                    ? "Required"
                    : selectedCapabilities.local_arming_required === false
                      ? "Not required"
                      : "Unknown / not reported"}
                </dd>
              </div>
            </dl>
          )}
          <section className="command-history" aria-labelledby="command-history-heading">
            <div className="command-history__heading">
              <h3 id="command-history-heading">Recent remote commands</h3>
              <span>{activeMlBreakerLabel}</span>
            </div>
            {commandListLoading && (
              <p className="command-history__message" role="status">
                Loading command status...
              </p>
            )}
            {commandListError && (
              <p className="delete-breaker-error" role="alert">
                Could not refresh command status: {commandListError}
              </p>
            )}
            {!activeMlBreakerId && (
              <p className="command-history__message">
                Select a breaker to view its command history.
              </p>
            )}
            {activeMlBreakerId &&
              !commandListLoading &&
              !commandListError &&
              selectedBreakerCommands.length === 0 && (
                <p className="command-history__message">
                  No remote commands have been recorded for this breaker.
                </p>
              )}
            <ol className="command-history__list">
              {selectedBreakerCommands.slice(0, 5).map((command) => (
                <li className="command-history__item" key={command.command_id}>
                  <div className="command-history__item-heading">
                    <strong>{command.action} requested</strong>
                    <span
                      className={`command-status command-status--${String(command.status || "unknown").toLowerCase()}`}
                    >
                      {commandStatusLabel(command.status)}
                    </span>
                  </div>
                  <code className="command-history__id">
                    Command ID: {command.command_id}
                  </code>
                  <p>{commandStatusDescription(command)}</p>
                  {command.failure_reason && (
                    <p className="command-history__failure">
                      Controller reason: {command.failure_reason}
                    </p>
                  )}
                  {command.acknowledged_at && (
                    <p className="command-history__ack-source">
                      {commandAcknowledgmentLabel(command.ack_source)}
                    </p>
                  )}
                  <dl>
                    <div>
                      <dt>Requested</dt>
                      <dd>{formatDate(command.requested_at)}</dd>
                    </div>
                    {command.delivered_at && (
                      <div>
                        <dt>Delivered</dt>
                        <dd>{formatDate(command.delivered_at)}</dd>
                      </div>
                    )}
                    {command.acknowledged_at && (
                      <div>
                        <dt>Acknowledged</dt>
                        <dd>{formatDate(command.acknowledged_at)}</dd>
                      </div>
                    )}
                    {command.expires_at && (
                      <div>
                        <dt>Server deadline</dt>
                        <dd>{formatDate(command.expires_at)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Reported output</dt>
                      <dd>{command.reported_output_state || "Unknown"}</dd>
                    </div>
                    <div>
                      <dt>Physical feedback</dt>
                      <dd>
                        {!command.physical_feedback_state ||
                        command.physical_feedback_state === "UNKNOWN"
                          ? "Unavailable"
                          : command.physical_feedback_state}
                      </dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ol>
          </section>
          {deleteError && (
            <p className="delete-breaker-error" role="alert">
              {deleteError}
            </p>
          )}
          <div className="breaker-summary">
            <div className="breaker-icon" aria-hidden="true">✓</div>
            <div>
              <strong>{breaker.detail}</strong>
              <p className="muted-text">Last event: {breaker.lastEvent}</p>
            </div>
          </div>
          <div className="breaker-metrics">
            <div>
              <span className="metric-label">Reporting coverage (24h)</span>
              <strong>{breaker.uptime}</strong>
            </div>
            <div>
              <span className="metric-label">Reported breaker state</span>
              <strong>{breaker.status}</strong>
            </div>
            <div>
              <span className="metric-label">Last sensor reading</span>
              <strong>{formatDate(selectedBreakerLatest?.measured_at)}</strong>
            </div>
          </div>
        </section>

        {selectedDeviceId && (
          <section className="additional-breakers" aria-labelledby="additional-breakers-heading">
            <div className="section-title-row">
              <div>
                <p className="eyebrow">{selectedPanel?.name || "Unassigned breakers"}</p>
                <h2 id="additional-breakers-heading">Other logical breakers</h2>
              </div>
              <span className="muted-text">
                Breaker identity and controller/channel assignments remain distinct.
              </span>
            </div>
            {breakerListLoading && (
              <p className="breaker-list-message" role="status">Loading circuits...</p>
            )}
            {breakerListError && (
              <p className="delete-breaker-error" role="alert">
                Could not load circuits: {breakerListError}
              </p>
            )}
            {!breakerListLoading && !breakerListError && additionalBreakers.length === 0 && (
              <p className="breaker-list-message">No additional circuits are registered.</p>
            )}
            {additionalBreakers.length > 0 && (
              <ul className="additional-breaker-list">
                {additionalBreakers.map((item) => {
                  const isDeletingThisBreaker =
                    deletingResourceId === item.breaker_id;
                  return (
                    <li className="additional-breaker-row" key={item.breaker_id}>
                      <div>
                        <strong>{item.name || `Channel ${item.channel_number}`}</strong>
                        <span>
                          Channel {item.channel_number} · ID {item.breaker_id}
                        </span>
                      </div>
                      <button
                        className="delete-breaker-button"
                        type="button"
                        onClick={() => handleDeleteLogicalBreaker(item)}
                        disabled={isDeleting}
                      >
                        {isDeletingThisBreaker ? "Deleting circuit..." : "Delete circuit"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <MeasurementsPanel
          breakerId={activeMlBreakerId}
          breaker={selectedBreakerData}
        />
        <BreakerEventHistory
          breakerId={activeMlBreakerId}
          capabilities={selectedCapabilities}
        />

        <section className="sensor-section" aria-labelledby="sensors-heading">
          <div className="section-title-row">
            <div>
              <p className="eyebrow">Telemetry</p>
              <h2 id="sensors-heading">Sensor data</h2>
              {activeMlBreakerLabel && (
                <p className="muted-text">{activeMlBreakerLabel}</p>
              )}
            </div>
            <span className="muted-text">
              {sensors.filter(
                (sensor) =>
                  sensor.value !== "--" &&
                  selectedBreakerReadingFresh &&
                  !sensorFault
              ).length}
              {sensorFault
                ? " readings suppressed — meter fault"
                : !selectedBreakerLatest
                  ? " measurements unavailable"
                  : !selectedBreakerReadingFresh
                    ? " readings — latest sample stale"
                    : !sensorHealthy
                  ? " measurements present — sensor health unverified"
                  : " reporting measurements"}
            </span>
          </div>
          {selectedBreakerError && (
            <p className="chart-data-error" role="alert">
              Could not load the selected breaker’s latest settings and measurement:{" "}
              {selectedBreakerError}
            </p>
          )}
          {!selectedBreakerError && activeMlBreakerId && !selectedBreakerData && (
            <p className="chart-data-status" role="status">
              Loading the selected breaker’s latest measurement...
            </p>
          )}
          <div className="sensor-grid">
            {sensors.map((sensor) => (
              <article className={`sensor-card sensor-card--${sensor.tone}`} key={sensor.label}>
                <div className="sensor-card__topline">
                  <span className="sensor-label">{sensor.label}</span>
                  <span className="sensor-status">{sensor.status}</span>
                </div>
                <p className="sensor-value">
                  {sensor.value}
                  {sensor.value !== "--" && sensor.unit && <span>{sensor.unit}</span>}
                </p>
                <p className="sensor-caption">
                  {sensor.status === "Faulted"
                    ? "Meter fault reported — live measurement unavailable"
                    : sensor.status === "Unavailable"
                    ? "Unavailable — no measurement received"
                    : sensor.status === "Stale"
                      ? "Waiting for updated reading"
                      : sensor.status === "Watch"
                        ? "Above configured threshold"
                        : "Within configured threshold"}
                </p>
              </article>
            ))}
          </div>
        </section>

        <div id="ai-learning" className="dashboard-ai-learning">
          {selectedDeviceId ? (
            <>
              <AIInsightsPanel
                key={`${selectedDeviceId}:${activeMlBreakerId}`}
                deviceLabel={device?.nickname || device?.device_id || ""}
                breakers={panelBreakers}
                breakerId={activeMlBreakerId}
                breakerListLoading={breakerListLoading}
                breakerListError={breakerListError}
                onBreakerChange={selectBreaker}
              />
              <ApplianceLearningPanel
                key={`${selectedDeviceId}:${activeMlBreakerId}`}
                breakerId={activeMlBreakerId}
                breakerLabel={activeMlBreakerLabel}
              />
            </>
          ) : (
            <section className="ai-learning-empty" aria-labelledby="ai-learning-empty-heading">
              <p className="eyebrow">AI / LEARNING</p>
              <h2 id="ai-learning-empty-heading">
                {breakerListError
                  ? "Live insights are unavailable"
                  : "Live insights need a selected breaker"}
              </h2>
              <p>
                {breakerListError
                  ? "Panel and breaker information could not be loaded. Restore the backend connection and reload before using AI predictions or learning sessions."
                  : "Connect a controller and select a breaker to view backend predictions or record appliance learning sessions. No sample insights are shown."}
              </p>
            </section>
          )}
        </div>

        <AlertsHistory selectedBreakerId={activeMlBreakerId} />
      </main>

      {isModalOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => !isSaving && setIsModalOpen(false)}
        >
          <div
            className="breaker-modal"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-heading"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">Equipment setup</p>
                <h2 id="modal-heading">Add ESP32 controller</h2>
              </div>
              <button
                className="modal-close"
                type="button"
                aria-label="Close add controller dialog"
                onClick={() => setIsModalOpen(false)}
                disabled={isSaving}
              >×</button>
            </div>
            <form className="breaker-form" onSubmit={handleAddBreaker}>
              <label>
                Device ID
                <span className="device-id-row">
                  <input
                    name="deviceId"
                    value={formData.deviceId}
                    onChange={handleFormChange}
                    placeholder="esp32-1"
                    maxLength={64}
                    required
                    autoFocus
                  />
                  <button
                    className="channel-edit-button"
                    type="button"
                    onClick={handleGenerateDeviceId}
                  >
                    Generate ID
                  </button>
                </span>
                <span className="form-hint">
                This ID identifies the physical ESP32 controller, which uses one API key for its assigned channels.
                </span>
              </label>
              <label>
                Logical breaker ID
                <span className="device-id-row">
                <input
                  name="breakerId"
                  value={formData.breakerId}
                  onChange={handleFormChange}
                  maxLength={64}
                  required
                />
                <button
                  className="channel-edit-button"
                  type="button"
                  onClick={handleGenerateBreakerId}
                >
                  Generate ID
                </button>
                </span>
                <span className="form-hint">
                This identifies the logical circuit and is distinct from the ESP32 controller ID.
                </span>
              </label>
              <label>
                First breaker name
                <input
                  name="name"
                  value={formData.name}
                  onChange={handleFormChange}
                  placeholder="e.g. Workshop breaker"
                  required
                />
              </label>
              <label>
                Controller location (optional)
                <input
                  name="location"
                  value={formData.location}
                  onChange={handleFormChange}
                  placeholder="e.g. Workshop"
                />
              </label>
              <label>
                Assign breaker to panel
                <select
                name="panelId"
                value={formData.panelId}
                  onChange={handleFormChange}
                >
                <option value="">Unassigned</option>
                {panels.map((panel) => (
                  <option key={panel.panel_id} value={panel.panel_id}>
                    {panel.name}
                  </option>
                ))}
                </select>
              </label>
              <label>
                Rated current (optional)
                <span className="input-with-unit">
                  <input
                    name="capacity"
                    type="number"
                    min="0"
                    step="any"
                    value={formData.capacity}
                    onChange={handleFormChange}
                    placeholder="Not set"
                  />
                  <span>amps</span>
                </span>
              </label>
              <p className="muted-text">
                The controller is provisioned once. Its first logical breaker maps to physical channel 1.
              </p>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <div className="modal-actions">
                <button
                  className="cancel-button"
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSaving}
                >Cancel</button>
                <button className="submit-button" type="submit" disabled={isSaving}>
                  {isSaving ? "Registering..." : "Register controller"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {isCircuitModalOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => !isSavingCircuit && setIsCircuitModalOpen(false)}
        >
          <div
            className="breaker-modal"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="circuit-modal-heading"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">Logical circuit setup</p>
                <h2 id="circuit-modal-heading">Add logical breaker</h2>
              </div>
              <button
                className="modal-close"
                type="button"
                aria-label="Close add breaker dialog"
                onClick={() => setIsCircuitModalOpen(false)}
                disabled={isSavingCircuit}
              >×</button>
            </div>
            <form className="breaker-form" onSubmit={handleAddLogicalBreaker}>
              <label>
                Logical breaker ID
                <span className="device-id-row">
                  <input
                    name="breakerId"
                    value={circuitForm.breakerId}
                    onChange={handleCircuitFormChange}
                    maxLength={64}
                    required
                  />
                  <button
                    className="channel-edit-button"
                    type="button"
                    onClick={() => {
                      try {
                        setCircuitForm((current) => ({
                          ...current,
                          breakerId: createSecureId("breaker"),
                        }));
                        setCircuitError("");
                      } catch (error) {
                        setCircuitError(error.message);
                      }
                    }}
                  >
                    Generate ID
                  </button>
                </span>
              </label>
              <label>
                Breaker name
                <input
                  name="name"
                  value={circuitForm.name}
                  onChange={handleCircuitFormChange}
                  required
                />
              </label>
              <label>
                ESP32 controller
                <select
                  name="controllerId"
                  value={circuitForm.controllerId}
                  onChange={handleCircuitFormChange}
                  required
                >
                  {devices.map((item) => (
                    <option key={item.device_id} value={item.device_id}>
                      {item.nickname || item.device_id} · {item.device_id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Physical channel
                <select
                  name="channelNumber"
                  value={circuitForm.channelNumber}
                  onChange={handleCircuitFormChange}
                  required
                >
                  {!circuitForm.channelNumber && (
                    <option value="">No free channel available</option>
                  )}
                  {[1, 2, 3, 4, 5, 6, 7, 8]
                    .filter(
                      (channelNumber) =>
                        !allBreakers.some(
                          (breaker) =>
                            breaker.controller_id === circuitForm.controllerId &&
                            breaker.channel_number === channelNumber
                        )
                    )
                    .map((channelNumber) => (
                      <option key={channelNumber} value={channelNumber}>
                        Channel {channelNumber}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Assign to panel
                <select
                  name="panelId"
                  value={circuitForm.panelId}
                  onChange={handleCircuitFormChange}
                >
                  <option value="">Unassigned</option>
                  {panels.map((panel) => (
                    <option key={panel.panel_id} value={panel.panel_id}>
                      {panel.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Breaker location (optional)
                <input
                  name="location"
                  value={circuitForm.location}
                  onChange={handleCircuitFormChange}
                />
              </label>
              <label>
                Rated current (optional)
                <span className="input-with-unit">
                  <input
                    name="ratedCurrent"
                    type="number"
                    min="0"
                    step="any"
                    value={circuitForm.ratedCurrent}
                    onChange={handleCircuitFormChange}
                    placeholder="Not set"
                  />
                  <span>A</span>
                </span>
              </label>
              {circuitError && <p className="form-error" role="alert">{circuitError}</p>}
              <div className="modal-actions">
                <button
                  className="cancel-button"
                  type="button"
                  onClick={() => setIsCircuitModalOpen(false)}
                  disabled={isSavingCircuit}
                >Cancel</button>
                <button className="submit-button" type="submit" disabled={isSavingCircuit}>
                  {isSavingCircuit ? "Adding..." : "Add breaker"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {isPanelModalOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={() => !isSavingPanel && setIsPanelModalOpen(false)}
        >
          <div
            className="breaker-modal"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="panel-modal-heading"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <p className="eyebrow">Panel management</p>
                <h2 id="panel-modal-heading">
                  {panelModalMode === "rename" ? "Rename panel" : "Create panel"}
                </h2>
              </div>
              <button
                className="modal-close"
                type="button"
                aria-label="Close panel dialog"
                onClick={() => setIsPanelModalOpen(false)}
                disabled={isSavingPanel}
              >×</button>
            </div>
            <form className="breaker-form" onSubmit={handleSavePanel}>
              <label>
                Panel name
                <input
                  value={panelNameDraft}
                  onChange={(event) => setPanelNameDraft(event.target.value)}
                  maxLength={100}
                  required
                  autoFocus
                />
              </label>
              <label>
                Panel location (optional)
                <input
                  value={panelLocationDraft}
                  onChange={(event) => setPanelLocationDraft(event.target.value)}
                  maxLength={100}
                />
              </label>
              {panelActionError && <p className="form-error" role="alert">{panelActionError}</p>}
              <div className="modal-actions">
                <button
                  className="cancel-button"
                  type="button"
                  onClick={() => setIsPanelModalOpen(false)}
                  disabled={isSavingPanel}
                >Cancel</button>
                <button className="submit-button" type="submit" disabled={isSavingPanel}>
                  {isSavingPanel ? "Saving..." : panelModalMode === "rename" ? "Save panel" : "Create panel"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
    </AlertsCenterProvider>
  );
}

export default SuccessPage;
