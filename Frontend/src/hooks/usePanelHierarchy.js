import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { resolvePanelSelection } from "../utils/panelSelection";

function isPanelResponse(result) {
  return (
    Array.isArray(result?.panels) &&
    result.panels.every(
      (panel) => typeof panel.panel_id === "string" && Array.isArray(panel.breakers)
    ) &&
    Array.isArray(result?.unassigned_breakers)
  );
}

export default function usePanelHierarchy() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialPanelId = useRef(searchParams.get("panel_id") || "");
  const initialBreakerId = useRef(searchParams.get("breaker_id") || "");
  const initialControllerId = useRef(searchParams.get("controller_id") || "");
  const initializedSelection = useRef(false);
  const selectionRef = useRef({ panelId: null, breakerId: "" });
  const [panels, setPanels] = useState([]);
  const [unassignedBreakers, setUnassignedBreakers] = useState([]);
  const [selectedPanelId, setSelectedPanelId] = useState(null);
  const [selectedBreakerId, setSelectedBreakerId] = useState("");
  const [loadingPanels, setLoadingPanels] = useState(true);
  const [panelError, setPanelError] = useState("");

  const breakers = useMemo(
    () => (selectedPanelId
      ? panels.find((panel) => panel.panel_id === selectedPanelId)?.breakers || []
      : unassignedBreakers),
    [panels, selectedPanelId, unassignedBreakers]
  );
  const selectedPanel = panels.find((panel) => panel.panel_id === selectedPanelId) || null;
  const selectedBreaker = breakers.find(
    (breaker) => breaker.breaker_id === selectedBreakerId
  ) || null;

  useEffect(() => {
    selectionRef.current = {
      panelId: selectedPanelId,
      breakerId: selectedBreakerId,
    };
  }, [selectedBreakerId, selectedPanelId]);

  const applyPanelResponse = useCallback((result, selection = {}) => {
    if (!isPanelResponse(result)) {
      throw new Error("The server returned an unexpected panel hierarchy.");
    }
    setPanelError("");
    setPanels(result.panels);
    setUnassignedBreakers(result.unassigned_breakers);

    const resolved = resolvePanelSelection({
      hierarchy: result,
      selection,
      currentSelection: selectionRef.current,
      initialSelection: {
        panelId: initialPanelId.current,
        breakerId: initialBreakerId.current,
        controllerId: initialControllerId.current,
      },
      initialized: initializedSelection.current,
    });
    const nextPanelId = resolved.panelId;
    const nextBreakerId = resolved.breakerId;
    initializedSelection.current = resolved.initialized;
    selectionRef.current = {
      panelId: nextPanelId || null,
      breakerId: nextBreakerId || "",
    };
    setSelectedPanelId(nextPanelId || null);
    setSelectedBreakerId(nextBreakerId || "");
    return result;
  }, []);

  const refreshPanels = useCallback(async (selection = {}) => {
    try {
      const result = await api.getPanels();
      return applyPanelResponse(result, selection);
    } catch (error) {
      setPanelError(error.message);
      throw error;
    } finally {
      setLoadingPanels(false);
    }
  }, [applyPanelResponse]);

  useEffect(() => {
    let active = true;
    api.getPanels()
      .then((result) => {
        if (active) applyPanelResponse(result);
      })
      .catch((error) => {
        if (active) setPanelError(error.message);
      })
      .finally(() => {
        if (active) setLoadingPanels(false);
      });
    return () => {
      active = false;
    };
  }, [applyPanelResponse]);

  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    if (selectedPanelId) next.set("panel_id", selectedPanelId);
    else next.delete("panel_id");
    if (selectedBreakerId) next.set("breaker_id", selectedBreakerId);
    else next.delete("breaker_id");
    if (selectedBreaker?.controller_id) {
      next.set("controller_id", selectedBreaker.controller_id);
    } else {
      next.delete("controller_id");
    }
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [
    searchParams,
    selectedBreaker,
    selectedBreakerId,
    selectedPanelId,
    setSearchParams,
  ]);

  const selectPanel = useCallback((panelId) => {
    const nextPanelId = panelId || null;
    const group = nextPanelId
      ? panels.find((panel) => panel.panel_id === nextPanelId)?.breakers || []
      : unassignedBreakers;
    const breakerId = group[0]?.breaker_id || "";
    selectionRef.current = { panelId: nextPanelId, breakerId };
    setSelectedPanelId(nextPanelId);
    setSelectedBreakerId(breakerId);
  }, [panels, unassignedBreakers]);

  const selectBreaker = useCallback((breakerId) => {
    selectionRef.current = {
      ...selectionRef.current,
      breakerId,
    };
    setSelectedBreakerId(breakerId);
  }, []);

  return {
    panels,
    unassignedBreakers,
    breakers,
    allBreakers: [
      ...unassignedBreakers,
      ...panels.flatMap((panel) => panel.breakers),
    ],
    selectedPanel,
    selectedPanelId,
    selectedBreaker,
    selectedBreakerId,
    selectPanel,
    selectBreaker,
    refreshPanels,
    loadingPanels,
    panelError,
  };
}
