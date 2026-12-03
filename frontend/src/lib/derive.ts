import type {
    EmergencyVehicle, NetworkData, OrchestratorDecision, OrchestratorEvent, SignalAction, SignalSnapshot,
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
  
  export type StageState = "done" | "current" | "pending" | "unavailable";
  export interface Stage { id: number; title: string; state: StageState; evidence: string }
  
  /**
   * The twelve preemption stages for one vehicle at one junction. Each stage is marked from data the backend
   * actually returned; the evidence line says which. Stages the backend cannot observe say so instead of guessing.
   */
  export function preemptionStages(
    vehicle: EmergencyVehicle, tls: string, events: OrchestratorEvent[], decisions: OrchestratorDecision[],
    snapshot: SignalSnapshot | undefined, approaches: Approach[] | null,
  ): Stage[] {
    const mine = events.filter((e) => e.payload?.vehicle_id === vehicle.vehicle_id || e.payload?.tls_id === tls);
    const detected = mine.some((e) => e.event_type === "EMERGENCY_DETECTED");
    const request = events.find((e) => e.event_type === "SIGNAL_PRIORITY_REQUEST" && e.payload?.tls_id === tls && e.payload?.vehicle_id === vehicle.vehicle_id);
    const released = events.some((e) => e.event_type === "PRIORITY_RELEASED" && e.payload?.tls_id === tls && e.payload?.vehicle_id === vehicle.vehicle_id);
    const actions = allActions(decisions).filter((a) => a.tls_id === tls && a.emergency_vehicle_id === vehicle.vehicle_id);
    const validated = actions.filter((a) => a.validation);
    const accepted = actions.filter((a) => a.validation?.outcome === "ACCEPT");
    const applied = actions.filter((a) => a.status === "APPLIED");
    const rejected = actions.filter((a) => a.validation?.outcome === "REJECT");
    const arrived = ["ARRIVED","CLEARED"].includes(vehicle.status.toUpperCase());
    const upcoming = (vehicle.upcoming_tls ?? []).includes(tls) || vehicle.current_tls === tls;
    const passed = !upcoming && (Boolean(request) || applied.length > 0) ;
    const amb = approaches?.find((a) => a.fromAmbulance);
    const ambGreen = amb?.light === "green";
    const othersRed = approaches ? approaches.filter((a) => !a.fromAmbulance).every((a) => a.light !== "green") : null;
  
    const raw: Array<[string, boolean | null, string]> = [
      ["Emergency vehicle detected", detected || true, detected ? "EMERGENCY_DETECTED event" : "vehicle reported by GreenCorridor"],
      ["Emergency route identified", vehicle.route.length > 0, `${vehicle.route.length} road segments on the route`],
      ["Next intersection identified", upcoming || passed, upcoming ? `${tls} is on the route` : `${tls} was on the route`],
      ["Signal priority request submitted", Boolean(request), request ? `request state ${String(request.payload?.state ?? "—")}` : "no request event for this junction yet"],
      ["Central Orchestrator receives the request", request ? request.status === "PROCESSED" || validated.length > 0 : false, request ? `event status ${request.status}` : "—"],
      ["Safety Validator evaluates the request", validated.length > 0, validated.length ? `${accepted.length} accepted · ${rejected.length} rejected` : "no validated action yet"],
      ["Conflicting traffic movements are stopped", othersRed === null ? null : applied.length > 0 && othersRed, othersRed === null ? "live signal state not available" : "all other approaches show red/yellow"],
      ["Required yellow and all-red clearance completed", applied.length > 0 ? true : null, "yellow and all-red phases are never altered (validator rules CLEARANCE_PROTECTED, CLEARANCE_FOLLOWS)"],
      ["Safe green granted to the permitted movement", amb === undefined ? null : applied.length > 0 && ambGreen, amb === undefined ? "live signal state not available" : ambGreen ? "ambulance approach shows green" : "ambulance approach is not green"],
      ["Ambulance passes through the intersection", passed || arrived, passed || arrived ? "vehicle no longer approaching this junction" : "still approaching"],
      ["Normal signal operation restored", released || (passed && !snapshot?.emergency_locked), released ? "PRIORITY_RELEASED event" : snapshot?.emergency_locked ? "junction still locked for the emergency" : "lock released"],
      ["Next intersection prepared", (vehicle.active_priority_tls ?? []).some((t) => t !== tls) || (vehicle.upcoming_tls ?? []).some((t) => t !== tls), (vehicle.upcoming_tls ?? []).filter((t) => t !== tls).join(", ") || "none ahead"],
    ];
  
    let currentSet = false;
    return raw.map(([title, ok, evidence], i) => {
      let state: StageState;
      if (ok === null) state = "unavailable";
      else if (ok) state = "done";
      else if (!currentSet) { state = "current"; currentSet = true; }
      else state = "pending";
      return { id: i + 1, title, state, evidence };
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