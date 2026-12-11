export function isPanelHierarchy(result) {
  if (!Array.isArray(result?.panels) || !Array.isArray(result.unassigned_breakers)) return false;
  const panelIds = new Set(), breakerIds = new Set();
  for (const panel of result.panels) {
    if (typeof panel?.panel_id !== "string" || !panel.panel_id || panelIds.has(panel.panel_id) || !Array.isArray(panel.breakers)) return false;
    panelIds.add(panel.panel_id);
  }
  for (const breaker of [...result.unassigned_breakers, ...result.panels.flatMap(p => p.breakers)]) {
    if (typeof breaker?.breaker_id !== "string" || !breaker.breaker_id || breakerIds.has(breaker.breaker_id)) return false;
    breakerIds.add(breaker.breaker_id);
  }
  return true;
}
