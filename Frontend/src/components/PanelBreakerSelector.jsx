import "./PanelBreakerSelector.css";

function PanelBreakerSelector({
  panels,
  breakers,
  selectedPanelId,
  selectedBreakerId,
  onPanelChange,
  onBreakerChange,
  disabled = false,
}) {
  return (
    <div className="panel-breaker-selector">
      <label>
        Panel
        <select
          aria-label="Select panel"
          value={selectedPanelId || ""}
          onChange={(event) => onPanelChange(event.target.value)}
          disabled={disabled}
        >
          <option value="">Unassigned breakers</option>
          {panels.map((panel) => (
            <option key={panel.panel_id} value={panel.panel_id}>
              {panel.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Breaker
        <select
          aria-label="Select logical breaker"
          value={selectedBreakerId}
          onChange={(event) => onBreakerChange(event.target.value)}
          disabled={disabled || breakers.length === 0}
        >
          <option value="">
            {breakers.length ? "Select a breaker" : "No breakers in this panel"}
          </option>
          {breakers.map((breaker) => (
            <option key={breaker.breaker_id} value={breaker.breaker_id}>
              {breaker.name || `Breaker ${breaker.channel_number}`} ·{" "}
              {breaker.controller_name || breaker.controller_id} · channel{" "}
              {breaker.channel_number}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export default PanelBreakerSelector;
