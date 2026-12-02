export const DUAL_DEMO_FIRMWARE = "pzem-v1-dual-demo-8";
const SUPPORTED_DUAL_DEMO_FIRMWARE = new Set(["pzem-v1-dual-demo-6", "pzem-v1-dual-demo-7", DUAL_DEMO_FIRMWARE]);

export function getControllerControlSupport(controller, expectedId, channel) {
  const matching = Boolean(expectedId) && controller?.controller_id === expectedId;
  const demo = matching && SUPPORTED_DUAL_DEMO_FIRMWARE.has(controller.firmware_version);
  const validChannel = channel === 1 || channel === 2;
  return {
    channelSupported: channel === 1 || (demo && channel === 2),
    onSupported: demo && validChannel,
    boundedDemo: demo && validChannel,
  };
}

export function breakerCommandTarget(status, pendingAction) {
  return status === "ON" || status === "TRIPPED" || pendingAction === "ON" ? "OFF" : "ON";
}

export function isBreakerControlDisabled({
  isCommanding,
  isDeleting,
  commandPending,
  pendingAction,
  onFirmwareSupported = true,
  commandListLoading,
  commandListError,
  hasBreaker,
  controllerChannelSupported,
  status,
  deviceConnected,
  sensorFault,
  readingFresh,
}) {
  const commandTarget = breakerCommandTarget(status, pendingAction);
  return (
    isCommanding ||
    isDeleting ||
    (commandPending && pendingAction !== "ON") ||
    (commandTarget === "ON" && (commandListLoading || Boolean(commandListError))) ||
    !hasBreaker ||
    (commandTarget === "ON" && (!controllerChannelSupported || !onFirmwareSupported)) ||
    status === "TRIPPED" ||
    !["ON", "OFF", "TRIPPED"].includes(status) ||
    (commandTarget === "ON" &&
      (!deviceConnected || sensorFault || !readingFresh || status !== "OFF"))
  );
}
