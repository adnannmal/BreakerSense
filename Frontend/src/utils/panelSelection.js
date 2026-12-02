function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function resolvePanelSelection({
  hierarchy,
  selection = {},
  currentSelection = { panelId: null, breakerId: "" },
  initialSelection = {},
  initialized = false,
}) {
  const allBreakers = [
    ...hierarchy.unassigned_breakers,
    ...hierarchy.panels.flatMap((panel) => panel.breakers),
  ];
  let panelId;
  let breakerId;

  if (hasOwn(selection, "breakerId")) {
    const found =
      typeof selection.breakerId === "string" && selection.breakerId
        ? allBreakers.find(
            (breaker) => breaker.breaker_id === selection.breakerId
          )
        : null;
    panelId = found
      ? found.panel_id || null
      : (hasOwn(selection, "panelId") ? selection.panelId : null) || null;
    if (selection.breakerId === null) {
      const group = panelId
        ? hierarchy.panels.find((panel) => panel.panel_id === panelId)
            ?.breakers || []
        : hierarchy.unassigned_breakers;
      breakerId = group[0]?.breaker_id || "";
    } else {
      breakerId = selection.breakerId || "";
    }
  } else if (hasOwn(selection, "panelId")) {
    panelId = selection.panelId || null;
    const group = panelId
      ? hierarchy.panels.find((panel) => panel.panel_id === panelId)?.breakers ||
        []
      : hierarchy.unassigned_breakers;
    breakerId = group[0]?.breaker_id || "";
  } else if (!initialized) {
    const requestedBreaker = initialSelection.breakerId
      ? allBreakers.find(
          (breaker) => breaker.breaker_id === initialSelection.breakerId
        )
      : initialSelection.controllerId
        ? allBreakers.find(
            (breaker) =>
              breaker.controller_id === initialSelection.controllerId
          )
        : null;
    if (requestedBreaker) {
      panelId = requestedBreaker.panel_id || null;
      breakerId = requestedBreaker.breaker_id;
    } else if (initialSelection.breakerId) {
      panelId = hierarchy.panels.some(
        (panel) => panel.panel_id === initialSelection.panelId
      )
        ? initialSelection.panelId
        : null;
      breakerId = "";
    } else if (
      initialSelection.panelId &&
      hierarchy.panels.some(
        (panel) => panel.panel_id === initialSelection.panelId
      )
    ) {
      panelId = initialSelection.panelId;
      breakerId =
        hierarchy.panels.find((panel) => panel.panel_id === panelId)?.breakers[0]
          ?.breaker_id || "";
    } else if (hierarchy.unassigned_breakers.length > 0) {
      panelId = null;
      breakerId = hierarchy.unassigned_breakers[0].breaker_id;
    } else {
      panelId = hierarchy.panels[0]?.panel_id || null;
      breakerId = hierarchy.panels[0]?.breakers[0]?.breaker_id || "";
    }
  } else {
    const previousBreaker = allBreakers.find(
      (breaker) => breaker.breaker_id === currentSelection.breakerId
    );
    const previousPanelStillExists =
      !currentSelection.panelId ||
      hierarchy.panels.some(
        (panel) => panel.panel_id === currentSelection.panelId
      );
    panelId = previousBreaker
      ? previousBreaker.panel_id || null
      : previousPanelStillExists
        ? currentSelection.panelId
        : null;
    const group = panelId
      ? hierarchy.panels.find((panel) => panel.panel_id === panelId)?.breakers ||
        []
      : hierarchy.unassigned_breakers;
    breakerId = previousBreaker?.breaker_id || group[0]?.breaker_id || "";
  }

  return {
    panelId: panelId || null,
    breakerId: breakerId || "",
    initialized: true,
  };
}
