import type {
    EmergencyVehicle, NetworkData, OrchestratorDecision, OrchestratorEvent, SignalAction, SignalSnapshot,
    SignalTransitionSnapshot,
  } from "./types";
  
  export type Compass = "N" | "E" | "S" | "W";
  export type Light = "green" | "yellow" | "red";

  export function activeEmergencyVehicles(vehicles: EmergencyVehicle[], simulationRunning: boolean): EmergencyVehicle[] {
    if (!simulationRunning) return [];
    return vehicles.filter((vehicle) => !["ARRIVED", "CLEARED"].includes(vehicle.status.toUpperCase()));
  }
  
  export function allActions(decisions: OrchestratorDecision[]): SignalAction[] {
    return decisions.flatMap((d) => d.signal_actions);
  }
  
  /** Safety counts over the decisions the dashboard actually loaded (a window, not the whole run). */
  export function safetyCounts(decisions: OrchestratorDecision[]) {
    const actions = allActions(decisions);
    const validated = actions.filter((a) => a.validation?.outcome === "ACCEPT").length;
    const rejected = actions.filter((a) => a.validation?.outcome === "REJECT").length;
    const applied = actions.filter((a) => a.status === "APPLIED").length;
    const appliedWithoutAccept = actions.filter((a) => a.status === "APPLIED" && a.validation?.outcome !== "ACCEPT").length;
    return { total: actions.length, validated, rejected, applied, appliedWithoutAccept };
  }
  
  const rank: Record<Light, number> = { green: 2, yellow: 1, red: 0 };
  
  function lightOf(ch: string): Light {
    if (ch === "G" || ch === "g") return "green";
    if (ch === "y" || ch === "Y") return "yellow";
    return "red";
  }
  
  export interface Approach { edge: string; compass: Compass; light: Light; fromAmbulance: boolean }
  
  /**
   * Approaches of one junction with the light each shows right now, from SUMO's own signal state string and the
   * junction's real controlled links (network.tlsLinks, side computed from edge geometry). Returns null when either is
   * missing, and the UI then labels the diagram conceptual.
   */
  export function approachesFor(
    tlsId: string, snapshot: SignalSnapshot | undefined, network: NetworkData | null, vehicle: EmergencyVehicle | undefined,
  ): Approach[] | null {
    const links = network?.tlsLinks?.[tlsId];
    if (!snapshot || !snapshot.state || !links?.length) return null;
    const bySide = new Map<Compass, { light: Light; edges: Set<string> }>();
    for (const link of links) {
      const ch = snapshot.state[link.index];
      if (ch === undefined) continue;
      const light = lightOf(ch);
      const cur = bySide.get(link.approach) ?? { light: "red" as Light, edges: new Set<string>() };
      if (rank[light] > rank[cur.light]) cur.light = light;
      cur.edges.add(link.from_edge);
      bySide.set(link.approach, cur);
    }
    const route = new Set(vehicle?.route ?? []);
    return [...bySide.entries()].map(([compass, v]) => ({
      edge: [...v.edges][0], compass, light: v.light, fromAmbulance: [...v.edges].some((e) => route.has(e)),
    }));
  }
  
  export type StageState = "done" | "current" | "pending" | "unavailable" | "rejected";
  export interface Stage { id: number; title: string; state: StageState; evidence: string }
  
  function observedClearance(
    tls: string,
    actions: SignalAction[],
    snapshot: SignalSnapshot | undefined,
    history: SignalTransitionSnapshot[],
  ): { state: StageState; evidence: string } {
    const action = actions
      .filter((item) => item.status === "APPLIED" && item.kind !== "RESTORE_PHASE")
      .sort((a, b) => (a.applied_at_s ?? a.created_at_s) - (b.applied_at_s ?? b.created_at_s))[0];
    if (!action) {
      return { state: "pending", evidence: "Waiting for an emergency signal action to be applied to SUMO." };
    }
    if (!snapshot?.program?.length) {
      return { state: "unavailable", evidence: "SUMO signal program is not available." };
    }

    const program = [...snapshot.program].sort((a, b) => a.index - b.index);
    const start = program.findIndex((phase) => phase.index === action.phase_index);
    if (start < 0) {
      return { state: "unavailable", evidence: "The applied action's SUMO phase is not in the reported program." };
    }

    const expected: number[] = [];
    for (let offset = 1; offset <= program.length; offset += 1) {
      const phase = program[(start + offset) % program.length];
      if (phase.kind === "green") break;
      if (phase.kind === "yellow" || phase.kind === "all_red") expected.push(phase.index);
    }
    if (expected.length === 0) {
      return { state: "unavailable", evidence: "No yellow or all-red clearance phase follows this phase in the reported program." };
    }

    const appliedAt = action.applied_at_s ?? action.created_at_s;
    const transitions = history
      .filter((item) => item.tls_id === tls && item.sim_time_s > appliedAt)
      .sort((a, b) => a.sim_time_s - b.sim_time_s);
    let observed = 0;
    for (const transition of transitions) {
      if (transition.phase_index === expected[observed]) observed += 1;
      if (observed === expected.length) break;
    }
    if (observed === expected.length) {
      const labels = expected.map((index) => program.find((phase) => phase.index === index)?.kind ?? "clearance");
      return { state: "done", evidence: `Observed SUMO clearance sequence: ${labels.join(" → ")}.` };
    }

    const observedLabels = expected.slice(0, observed)
      .map((index) => program.find((phase) => phase.index === index)?.kind ?? "clearance");
    const waitingFor = expected.slice(observed)
      .map((index) => program.find((phase) => phase.index === index)?.kind ?? "clearance");
    return {
      state: "current",
      evidence: `${observedLabels.length ? `Observed ${observedLabels.join(" → ")}; ` : ""}waiting for ${waitingFor.join(" → ")} in SUMO.`,
    };
  }

  /**
   * The twelve preemption stages for one vehicle at one junction. Each stage is marked from data the backend
   * actually returned; the evidence line says which. Stages the backend cannot observe say so instead of guessing.
   */
  export function preemptionStages(
    vehicle: EmergencyVehicle, tls: string, events: OrchestratorEvent[], decisions: OrchestratorDecision[],
    snapshot: SignalSnapshot | undefined, approaches: Approach[] | null, signalHistory: SignalTransitionSnapshot[] = [],
  ): Stage[] {
    const mine = events.filter((e) => e.payload?.vehicle_id === vehicle.vehicle_id
      || (e.payload?.tls_id === tls && e.payload?.vehicle_id == null));
    const detected = mine.some((e) => e.event_type === "EMERGENCY_DETECTED");
    const request = mine.find((e) => e.event_type === "SIGNAL_PRIORITY_REQUEST" && e.payload?.tls_id === tls);
    const released = mine.some((e) => e.event_type === "PRIORITY_RELEASED" && e.payload?.tls_id === tls);
    const actions = allActions(decisions).filter((a) => a.tls_id === tls && a.emergency_vehicle_id === vehicle.vehicle_id);
    const validated = actions.filter((a) => a.validation);
    const accepted = actions.filter((a) => a.validation?.outcome === "ACCEPT");
    const rejected = actions.filter((a) => a.validation?.outcome === "REJECT");
    const deferred = actions.filter((a) => a.validation?.outcome === "DEFER");
    const applied = actions.filter((a) => a.status === "APPLIED" && a.kind !== "RESTORE_PHASE");
    const restoreApplied = actions.some((a) => a.kind === "RESTORE_PHASE" && a.status === "APPLIED");
    const upcoming = (vehicle.upcoming_tls ?? []).includes(tls) || vehicle.current_tls === tls;
    const passed = released;
    const amb = approaches?.find((a) => a.fromAmbulance);
    const ambGreen = amb?.light === "green";
    const otherApproachesRed = approaches
      ? approaches.filter((a) => !a.fromAmbulance).every((a) => a.light === "red")
      : null;
    const clearance = observedClearance(tls, actions, snapshot, signalHistory);
    const normalRestored = snapshot?.emergency_locked === false && (released || restoreApplied);
    const nextAfterThis = (() => {
      const index = (vehicle.upcoming_tls ?? []).indexOf(tls);
      if (index >= 0) return vehicle.upcoming_tls?.[index + 1] ?? null;
      return vehicle.upcoming_tls?.[0] ?? null;
    })();
    const safetyEvidence = validated.length
      ? `${accepted.length} accepted · ${rejected.length} rejected · ${deferred.length} deferred`
      : "No validator result is recorded for this junction yet.";
    const raw: Array<[string, StageState, string]> = [
      ["Emergency vehicle detected", "done",
        detected ? "EMERGENCY_DETECTED event from GreenCorridor." : "Vehicle is present in GreenCorridor's live emergency state."],
      ["Emergency route identified", vehicle.route.length > 0 ? "done" : "pending",
        `${vehicle.route.length} route edges reported by GreenCorridor.`],
      ["Next intersection identified", upcoming ? "done" : passed ? "done" : "pending",
        upcoming ? `${tls} is current or upcoming.` : passed ? `${tls} was released after the vehicle passed.` : "No current/upcoming intersection reported for this junction."],
      ["Signal priority request submitted", request ? "done" : "pending",
        request ? `Request state: ${String(request.payload?.state ?? request.status)}.` : "No matching priority-request event is recorded."],
      ["Central Orchestrator processes the request",
        request?.status === "PROCESSED" || validated.length > 0 ? "done" : "pending",
        request ? `Event status: ${request.status}.` : "No matching processed request is recorded."],
      ["Safety Validator evaluates the request",
        rejected.length > 0 && accepted.length === 0 ? "rejected" : validated.length > 0 ? "done" : "pending",
        safetyEvidence],
      ["Other approaches are red while the ambulance approach is green",
        otherApproachesRed === null ? "unavailable"
          : applied.length > 0 && ambGreen && otherApproachesRed ? "done" : "pending",
        approaches === null ? "Current SUMO approach states are unavailable."
          : ambGreen && otherApproachesRed ? "Observed in the current SUMO signal state."
            : "The current SUMO signal state does not show this condition."],
      ["SUMO yellow/all-red clearance observed", clearance.state, clearance.evidence],
      ["Ambulance approach green observed",
        amb === undefined ? "unavailable" : applied.length > 0 && ambGreen ? "done" : "pending",
        amb === undefined ? "Current SUMO approach state is unavailable."
          : ambGreen ? "The ambulance route approach is green in the current SUMO state."
            : "The ambulance route approach is not currently green."],
      ["Ambulance passes through the intersection",
        passed ? "done" : upcoming ? "pending" : "unavailable",
        released ? "GreenCorridor reported PRIORITY_RELEASED for this intersection."
          : upcoming ? "Waiting for GreenCorridor to report release from this intersection."
            : "No matching intersection release is recorded."],
      ["Normal signal operation restored",
        normalRestored ? "done" : released && snapshot?.emergency_locked ? "current"
          : snapshot ? "pending" : "unavailable",
        !snapshot ? "Current SUMO signal state is unavailable."
          : normalRestored ? `Priority released; SUMO reports ${tls} is no longer emergency-locked.`
            : restoreApplied ? "A restore action was applied; waiting for the emergency lock to clear."
              : released ? "Priority released; waiting for the current SUMO lock state."
                : "No priority-release event is recorded."],
      ["Next intersection identified",
        nextAfterThis ? "done" : "unavailable",
        nextAfterThis ? `${nextAfterThis} is next after ${tls} on the reported route.`
          : `No subsequent intersection after ${tls} is reported.`],
    ];

    let currentSet = false;
    return raw.map(([title, result, evidence], index) => {
      let state = result;
      if (result === "pending") {
        state = currentSet ? "pending" : "current";
        currentSet = true;
      } else if (result === "rejected") {
        currentSet = true;
      }
      return { id: index + 1, title, state, evidence };
    });
  }
  
  export type ActionStage = "applied" | "approved" | "rejected" | "deferred" | "superseded" | "proposed";
  
  /** What actually happened to a signal action; a recommendation is never presented as an executed action. */
  export function actionStage(a: SignalAction): ActionStage {
    switch ((a.status ?? "").toUpperCase()) {
      case "APPLIED": return "applied";
      case "APPROVED": return "approved";
      case "REJECTED": return "rejected";
      case "DEFERRED": return "deferred";
      case "SUPERSEDED": return "superseded";
      default: return "proposed";
    }
  }
  
  export const STAGE_LABEL: Record<ActionStage, string> = {
    applied: "Applied to simulation", approved: "Approved, not yet applied", rejected: "Rejected by safety validator",
    deferred: "Deferred", superseded: "Superseded (emergency priority / conflict)", proposed: "Recommendation only",
  };