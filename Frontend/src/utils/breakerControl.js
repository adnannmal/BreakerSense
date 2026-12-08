export const DUAL_DEMO_FIRMWARE = "pzem-v1-dual-demo-8";
const SUPPORTED_DUAL_DEMO_FIRMWARE = new Set([
  "pzem-v1-dual-demo-6",
  "pzem-v1-dual-demo-7",
  DUAL_DEMO_FIRMWARE,
]);

export function getControllerControlSupport(controller, expectedId, channel) {
  const matching =
    Boolean(expectedId) && controller?.controller_id === expectedId;
  const demo =
    matching && SUPPORTED_DUAL_DEMO_FIRMWARE.has(controller.firmware_version);
  const validChannel = channel === 1 || channel === 2;

  return {
    channelSupported: channel === 1 || (demo && channel === 2),
    onSupported: demo && validChannel,
    boundedDemo: demo && validChannel,
  };
}

export function getBreakerReportedState(breaker) {
  const controlState = breaker?.control_status?.state?.toUpperCase();
  if (["TRIPPED", "ON", "OFF"].includes(controlState)) return controlState;

  const reportedState = breaker?.reported_contactor_state?.toUpperCase();
  return ["ON", "OFF"].includes(reportedState) ? reportedState : "UNKNOWN";
}

export function isBackendRemoteOnSupported(capabilities) {
  if (!Object.prototype.hasOwnProperty.call(capabilities || {}, "remote_on_off")) {
    return true;
  }
  return capabilities.remote_on_off === true;
}

export function getBreakerControlTarget(status, pendingCommandAction) {
  if (pendingCommandAction === "ON" || pendingCommandAction === "OFF") {
    return "OFF";
  }
  return status === "OFF" ? "ON" : "OFF";
}

export function isBreakerControlDisabled({
  isCommanding,
  isDeleting,
  pendingCommandAction,
  commandListLoading,
  commandListError,
  hasBreaker,
  controllerChannelSupported,
  onFirmwareSupported,
  status,
  deviceConnected,
  sensorHealthy,
  sensorFault,
  readingFresh,
}) {
  const commandTarget = getBreakerControlTarget(status, pendingCommandAction);
  if (
    isCommanding ||
    isDeleting ||
    !hasBreaker ||
    (commandTarget === "OFF" && pendingCommandAction === "OFF")
  ) {
    return true;
  }

  if (commandTarget === "OFF") return false;

  return (
    pendingCommandAction === "ON" ||
    commandListLoading ||
    Boolean(commandListError) ||
    !controllerChannelSupported ||
    !onFirmwareSupported ||
    status === "TRIPPED" ||
    status !== "OFF" ||
    !deviceConnected ||
    !sensorHealthy ||
    sensorFault ||
    !readingFresh
  );
}
