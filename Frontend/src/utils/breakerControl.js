export function isBreakerControlDisabled({
  isCommanding,
  isDeleting,
  commandPending,
  commandListLoading,
  commandListError,
  hasBreaker,
  controllerChannelSupported,
  status,
  deviceConnected,
  sensorFault,
  readingFresh,
}) {
  const commandTarget = status === "ON" || status === "TRIPPED" ? "OFF" : "ON";
  return (
    isCommanding ||
    isDeleting ||
    commandPending ||
    commandListLoading ||
    Boolean(commandListError) ||
    !hasBreaker ||
    !controllerChannelSupported ||
    status === "TRIPPED" ||
    !["ON", "OFF", "TRIPPED"].includes(status) ||
    (commandTarget === "ON" &&
      (!deviceConnected || sensorFault || !readingFresh || status !== "OFF"))
  );
}
