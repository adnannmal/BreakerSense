export const DUAL_DEMO_FIRMWARE = "pzem-v1-dual-demo-8";
const SUPPORTED_DUAL_DEMO_FIRMWARE = new Set(["pzem-v1-dual-demo-6", "pzem-v1-dual-demo-7", DUAL_DEMO_FIRMWARE]);
export function isBoundedFirmware(version) {
  return SUPPORTED_DUAL_DEMO_FIRMWARE.has(version) || ["pzem-v1-dual-fault-9", "pzem-v1-dual-protect-10", "pzem-v1-dual-protect-11", "pzem-v1-dual-protect-10-local"].includes(version);
}

export function getControllerControlSupport(controller, expectedId, channel, capabilities) {
  const matching = Boolean(expectedId) && controller?.controller_id === expectedId;
  const demo = matching && SUPPORTED_DUAL_DEMO_FIRMWARE.has(controller.firmware_version);
  const validChannel = channel === 1 || channel === 2;
  const qualified = matching && capabilities?.profile_verified === true &&
    capabilities.remote_on_off === true && capabilities.firmware_version === controller.firmware_version;
  const supported = capabilities ? qualified : demo;
  return {
    channelSupported: channel === 1 || (supported && channel === 2),
    onSupported: supported && validChannel,
    boundedDemo: supported && validChannel && isBoundedFirmware(controller?.firmware_version),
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
  protectionBlocked = false,
}) {
  const commandTarget = breakerCommandTarget(status, pendingAction);
  return (
    isCommanding ||
    isDeleting ||
    (commandPending && pendingAction !== "ON") ||
    (commandTarget === "ON" && (commandListLoading || Boolean(commandListError))) ||
    !hasBreaker ||
    (commandTarget === "ON" && (!controllerChannelSupported || !onFirmwareSupported)) ||
    (commandTarget === "ON" && protectionBlocked) ||
    status === "TRIPPED" ||
    !["ON", "OFF", "TRIPPED"].includes(status) ||
    (commandTarget === "ON" &&
      (!deviceConnected || sensorFault || !readingFresh || status !== "OFF"))
  );
}
