import { useEffect, useState } from "react";
import { api } from "../api";
import PanelBreakerSelector from "../components/PanelBreakerSelector";
import usePanelHierarchy from "../hooks/usePanelHierarchy";
import MeasurementsPanel from "./MeasurementsPanel";
import "./MeasurementsPage.css";

function MeasurementsPage() {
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
  const [breakerState, setBreakerState] = useState(null);
  const breakerData =
    breakerState?.breakerId === selectedBreakerId ? breakerState.data : null;
  const breakerError =
    breakerState?.breakerId === selectedBreakerId ? breakerState.error : "";
  useEffect(() => {
    if (!selectedBreakerId) return undefined;
    let active = true;
    let inFlight = false;

    async function loadBreaker() {
      if (inFlight) return;
      inFlight = true;
      try {
        const result = await api.getBreaker(selectedBreakerId);
        if (result?.breaker_id !== selectedBreakerId) {
          throw new Error("Unexpected breaker data returned by the backend.");
        }
        if (active) {
          setBreakerState({
            breakerId: selectedBreakerId,
            data: result,
            error: "",
          });
        }
      } catch (error) {
        if (active) {
          setBreakerState({
            breakerId: selectedBreakerId,
            data: null,
            error: error.message,
          });
        }
      } finally {
        inFlight = false;
      }
    }

    loadBreaker();
    const interval = setInterval(loadBreaker, 3000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [selectedBreakerId]);

  return (
    <div className="measurements-page">
      <main className="measurements-page-content">
        <div className="measurements-page-intro">
          <p>HISTORICAL DATA</p>
          <h1>Measurements</h1>
          <span>Review live readings, measurement history, and reported data coverage.</span>
        </div>

        <section className="measurements-resource" aria-label="Panel and breaker selection">
          <PanelBreakerSelector
            panels={panels}
            breakers={breakers}
            selectedPanelId={selectedPanelId}
            selectedBreakerId={selectedBreakerId}
            disabled={loadingPanels}
            onPanelChange={selectPanel}
            onBreakerChange={selectBreaker}
          />
        </section>

        {loadingPanels && <p className="measurements-page-status" role="status">Loading panels and breakers...</p>}
        {!loadingPanels && panels.length === 0 && hierarchy.unassignedBreakers.length === 0 && !panelError && (
          <p className="measurements-page-status">No breakers are registered yet. Add equipment from the dashboard.</p>
        )}
        {panelError && <p className="measurements-page-error" role="alert">{panelError}</p>}
        {!loadingPanels && selectedPanel && breakers.length === 0 && !panelError && (
          <p className="measurements-page-status">
            This panel is empty. It is ready for breaker assignments.
          </p>
        )}
        {breakerError && (
          <p className="measurements-page-error" role="alert">
            Could not load live data for this breaker: {breakerError}
          </p>
        )}
        {selectedBreakerId && (
          <MeasurementsPanel breakerId={selectedBreakerId} breaker={breakerData} />
        )}
        {selectedBreaker && !breakerData && !breakerError && (
          <p className="measurements-page-status" role="status">
            Loading live measurement...
          </p>
        )}
      </main>
    </div>
  );
}

export default MeasurementsPage;
