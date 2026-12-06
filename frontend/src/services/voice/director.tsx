import type { AgentStatus, EmergencyVehicle, OrchestratorDecision, OrchestratorEvent, SignalAction } from "../../lib/types";
import { LEVEL_HI } from "./messages";
import type { Candidate, MessageParams, VoiceAgent, VoicePriority } from "./types";

/** Everything the director may look at. All of it is existing application state; nothing is created here. */
export interface DirectorInput {
  /** False until the first successful poll. Nothing is announced before this. */
  ready: boolean;
  /** True while a poll error is outstanding (backend unreachable). */
  hasError: boolean;
  running: boolean;
  simTimeS: number;
  events: OrchestratorEvent[];
  decisions: OrchestratorDecision[];
  emergencyVehicles: EmergencyVehicle[];
  agents: AgentStatus[];
  /** TrafficMind's measured level per junction. Empty when TrafficMind has reported none. */
  junctionLevels: Record<string, string>;
  zoneNames: Record<string, string>;
  nowMs: number;
}

/** Events older than this (in simulated seconds) are history, not news. */
const STALE_EVENT_S = 120;
/** A poll error must persist this long before "connection lost" is announced (a single failed poll is not an outage). */
const OUTAGE_GRACE_MS = 6000;

const EMERGENCY_AGENT_TYPES = new Set(["EMERGENCY_DETECTED", "EMERGENCY_ROUTE_UPDATE", "SIGNAL_PRIORITY_REQUEST", "PRIORITY_RELEASED", "EMERGENCY_CLEARED"]);
const LEVEL_ORDER: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

const titleCase = (v: string) => v.charAt(0) + v.slice(1).toLowerCase();
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function levelParams(level: string | null): MessageParams {
  const up = (level ?? "").toUpperCase();
  return { level: up ? titleCase(up) : null, levelHi: LEVEL_HI[up] ?? null };
}

/**
 * Turns changes in real backend state into announcement candidates.
 *
 *  - The first snapshot is a baseline: everything already present is marked as seen, so opening the app (or a
 *    page) never replays history.
 *  - Every candidate has a stable key; a key is returned at most once, so repeated polling is silent.
 *  - A decrease in simulation time means the simulation was restarted; the baseline is re-taken.
 *  - Wording is chosen from the *observed* state of each record (an unvalidated action is never reported as approved).
 */
export class VoiceDirector {
  private seen = new Set<string>();
  private baselined = false;
  private lastRunning: boolean | null = null;
  private lastSimTime = -1;
  private lastLevels: Record<string, string> = {};
  private lastHealth = new Map<string, string>();
  private errorSinceMs: number | null = null;
  private outageAnnounced = false;
  private actionAnnounced = new Map<string, Set<string>>();

  reset(): void {
    this.seen.clear();
    this.baselined = false;
    this.lastRunning = null;
    this.lastSimTime = -1;
    this.lastLevels = {};
    this.lastHealth.clear();
    this.actionAnnounced.clear();
  }

  process(input: DirectorInput): Candidate[] {
    const out: Candidate[] = [];
    this.trackConnection(input, out);
    if (!input.ready || input.hasError) return out;

    if (this.baselined && input.simTimeS + 1e-6 < this.lastSimTime) this.reset(); // simulation restarted
    this.lastSimTime = input.simTimeS;

    if (!this.baselined) {
      this.baseline(input);
      return out;
    }

    // Simulation start / stop, observed as a transition of the backend's own `running` flag.
    if (this.lastRunning !== null && this.lastRunning !== input.running) {
      out.push(this.state(input.running ? "orch.sim_started" : "orch.sim_stopped", "orchestrator", "informational", input.simTimeS, `sim:${input.running}:${Math.floor(input.nowMs / 1000)}`));
    }
    this.lastRunning = input.running;

    this.fromAgents(input, out);
    this.fromEvents(input, out);
    this.fromDecisions(input, out);
    if (input.running) this.fromLevels(input, out);
    return out;
  }

  // ------------------------------------------------------------------ baseline
  private baseline(input: DirectorInput): void {
    for (const e of input.events) this.seen.add(`event:${e.event_id}`);
    for (const d of input.decisions) for (const a of d.signal_actions) this.actionAnnounced.set(a.action_id, this.stagesAlreadyTrue(a));
    this.lastRunning = input.running;
    this.lastLevels = { ...input.junctionLevels };
    for (const a of input.agents) this.lastHealth.set(a.agent, a.health);
    this.baselined = true;
  }

  // ---------------------------------------------------------------- connection
  private trackConnection(input: DirectorInput, out: Candidate[]): void {
    if (input.hasError) {
      if (this.errorSinceMs === null) this.errorSinceMs = input.nowMs;
      if (this.baselined && !this.outageAnnounced && input.nowMs - this.errorSinceMs >= OUTAGE_GRACE_MS) {
        this.outageAnnounced = true;
        out.push(this.state("orch.connection_lost", "orchestrator", "critical", null, `conn:lost:${this.errorSinceMs}`));
      }
      return;
    }
    if (this.errorSinceMs !== null && this.outageAnnounced && input.ready) {
      out.push(this.state("orch.connection_restored", "orchestrator", "important", null, `conn:restored:${input.nowMs}`));
    }
    this.errorSinceMs = null;
    this.outageAnnounced = false;
  }

  // -------------------------------------------------------------------- agents
  private fromAgents(input: DirectorInput, out: Candidate[]): void {
    for (const a of input.agents) {
      const before = this.lastHealth.get(a.agent);
      this.lastHealth.set(a.agent, a.health);
      const name = a.agent === "traffic_mind" ? "TrafficMind" : a.agent === "green_corridor" ? "GreenCorridor" : a.agent === "park_sense" ? "ParkSense" : String(a.agent);
      if (before === undefined) {
        out.push({ ...this.state("orch.agent_registered", "orchestrator", "informational", input.simTimeS, `agent:${a.agent}:registered`), params: { agent: name } });
      } else if (before !== a.health) {
        const bad = ["DEGRADED", "UNAVAILABLE", "FAILED"].includes(String(a.health));
        out.push({
          ...this.state("orch.agent_status", "orchestrator", bad ? "important" : "informational", input.simTimeS, `agent:${a.agent}:${before}>${a.health}:${Math.floor(input.nowMs / 1000)}`),
          params: { agent: name, health: titleCase(a.health) },
        });
      }
    }
  }

  // -------------------------------------------------------------------- events
  private fromEvents(input: DirectorInput, out: Candidate[]): void {
    const fresh = input.events
      .filter((e) => !this.seen.has(`event:${e.event_id}`))
      .sort((a, b) => a.timestamp_s - b.timestamp_s || a.created_at.localeCompare(b.created_at));
    for (const e of fresh) {
      this.seen.add(`event:${e.event_id}`);
      if (input.running && input.simTimeS - e.timestamp_s > STALE_EVENT_S) continue; // history, not news
      if (e.status === "FAILED" && !EMERGENCY_AGENT_TYPES.has(e.event_type)) continue;
      out.push(...this.fromEvent(e, input));
    }
  }

  private fromEvent(e: OrchestratorEvent, input: DirectorInput): Candidate[] {
    const k = (suffix: string) => `event:${e.event_id}:${suffix}`;
    const mk = (messageId: string, agent: VoiceAgent, priority: VoicePriority, params: MessageParams = {}): Candidate => ({
      key: k(messageId), agent, priority, messageId, params, simTimeS: e.timestamp_s, source: "event", refId: e.event_id,
    });
    const p = e.payload ?? {};
    const vehicleId = str(p.vehicle_id);
    const vehicle = vehicleId ? input.emergencyVehicles.find((v) => v.vehicle_id === vehicleId) : undefined;
    const zone = (id: unknown) => (typeof id === "string" ? input.zoneNames[id] ?? id : null);

    switch (e.event_type) {
      case "EMERGENCY_DETECTED": {
        const list = [mk("gc.detected", "green_corridor", "critical"), mk("orch.emergency_received", "orchestrator", "critical")];
        // TrafficMind only speaks if it actually has junction data to monitor with.
        if (Object.keys(input.junctionLevels).length > 0) list.push(mk("tm.emergency_monitoring", "traffic_mind", "critical"));
        return list;
      }
      case "EMERGENCY_ROUTE_UPDATE": {
        const initial = str(p.reason) === "initial plan" || Array.isArray(p.edges);
        if (!initial) return [mk("gc.route_check", "green_corridor", "critical")];
        const tls = vehicle?.upcoming_tls?.[0] ?? vehicle?.tls_id ?? null;
        return [mk("gc.route_planned", "green_corridor", "critical", { tls }), mk("orch.route_received", "orchestrator", "critical")];
      }
      case "SIGNAL_PRIORITY_REQUEST": {
        const tls = str(p.tls_id);
        return [mk("gc.priority_request", "green_corridor", "critical", { tls }), mk("orch.validation_pending", "orchestrator", "critical", { tls })];
      }
      case "PRIORITY_RELEASED": {
        const tls = str(p.tls_id);
        return [mk("gc.priority_released", "green_corridor", "critical", { tls }), mk("orch.intersection_updated", "orchestrator", "critical")];
      }
      case "EMERGENCY_CLEARED": {
        const journey = num(p.journey_time_s);
        return [mk("gc.completed", "green_corridor", "critical", { journey: journey === null ? null : Math.round(journey) }), mk("orch.emergency_completed", "orchestrator", "critical")];
      }
      case "TRAFFIC_CONGESTION": {
        const level = str(p.level);
        const high = (level ?? "").toUpperCase() === "HIGH";
        return [mk("tm.congestion", "traffic_mind", high ? "important" : "informational", { junction: str(p.entity_id), ...levelParams(level) })];
      }
      case "TRAFFIC_PREDICTION_ALERT":
        return [mk("tm.prediction", "traffic_mind", "important", { junction: str(p.junction_id), ...levelParams(str(p.predicted_level)) })];
      case "PARKING_ZONE_FULL":
        return [mk("ps.zone_full", "park_sense", "important", { zone: zone(p.zone_id) })];
      case "PARKING_DEMAND_ALERT":
        return [mk("ps.demand_alert", "park_sense", "important", { zone: zone(p.zone_id) })];
      case "PARKING_RECOMMENDATION_GENERATED":
        return [mk("ps.recommendation", "park_sense", "important", { zone: str(p.name) ?? zone(p.zone_id) })];
      case "PARKING_OCCUPANCY_CHANGE":
        return [mk("ps.occupancy_changed", "park_sense", "informational", { zone: zone(p.zone_id) })];
      case "PARKING_AVAILABILITY_INCREASED":
        return [mk("ps.availability_increased", "park_sense", "informational", { zone: zone(p.zone_id) })];
      case "PARKING_VEHICLE_ENTERED":
        return [mk("ps.vehicle_entered", "park_sense", "informational", { zone: zone(p.zone_id) })];
      case "PARKING_VEHICLE_LEFT":
        return [mk("ps.vehicle_left", "park_sense", "informational", { zone: zone(p.zone_id) })];
      default:
        return []; // AGENT_STATUS_CHANGE etc. are covered by observed agent health
    }
  }

  // ----------------------------------------------------------------- decisions
  private stagesAlreadyTrue(a: SignalAction): Set<string> {
    const done = new Set<string>(["seen"]);
    const status = (a.status ?? "").toUpperCase();
    if (a.validation?.outcome === "ACCEPT") done.add("accepted");
    if (a.validation?.outcome === "REJECT" || status === "REJECTED") done.add("rejected");
    if (a.validation?.outcome === "DEFER" || status === "DEFERRED") done.add("deferred");
    if (status === "APPROVED") done.add("approved");
    if (status === "APPLIED") { done.add("approved"); done.add("applied"); }
    return done;
  }

  private fromDecisions(input: DirectorInput, out: Candidate[]): void {
    const ordered = [...input.decisions].sort((a, b) => a.timestamp_s - b.timestamp_s);
    for (const d of ordered) {
      for (const a of d.signal_actions) {
        const done = this.actionAnnounced.get(a.action_id) ?? new Set<string>();
        const first = !this.actionAnnounced.has(a.action_id);
        if (first && input.running && input.simTimeS - d.timestamp_s > STALE_EVENT_S) {
          this.actionAnnounced.set(a.action_id, this.stagesAlreadyTrue(a));
          continue;
        }
        const emergency = Boolean(a.emergency_vehicle_id) || a.source_agent === "green_corridor";
        const status = (a.status ?? "").toUpperCase();
        const outcome = a.validation?.outcome;
        const tls = a.tls_id;
        const t = d.timestamp_s;
        const mk = (stage: string, messageId: string, agent: VoiceAgent, priority: VoicePriority, params: MessageParams = {}) => {
          if (done.has(stage)) return;
          done.add(stage);
          out.push({ key: `action:${a.action_id}:${stage}`, agent, priority, messageId, params: { tls, ...params }, simTimeS: t, source: "decision", refId: a.action_id });
        };

        if (emergency) {
          if (outcome === "ACCEPT") mk("accepted", "orch.validation_accepted", "orchestrator", "critical");
          if (outcome === "REJECT" || status === "REJECTED") {
            mk("rejected", "orch.validation_rejected", "orchestrator", "critical", { reason: a.validation?.violations?.[0] ?? a.validation?.message ?? null });
            mk("blocked", "gc.priority_blocked", "green_corridor", "critical");
          }
          if (outcome === "DEFER" || status === "DEFERRED") mk("deferred", "orch.validation_deferred", "orchestrator", "critical");
          if (status === "APPROVED") mk("approved", "gc.clearance_pending", "green_corridor", "critical");
          if (status === "APPLIED") {
            done.add("approved");
            mk("applied", "gc.priority_granted", "green_corridor", "critical");
            mk("applied-orch", "orch.priority_updated", "orchestrator", "critical");
          }
        } else if (a.source_agent === "traffic_mind") {
          // A recommendation is announced as a recommendation; "applied" only when the backend says APPLIED.
          mk("seen", "tm.recommendation", "traffic_mind", "important");
          if (outcome === "REJECT" || status === "REJECTED") mk("rejected", "orch.decision_blocked", "orchestrator", "important");
          if (status === "APPLIED") mk("applied", "tm.recommendation_applied", "traffic_mind", "important");
        }
        this.actionAnnounced.set(a.action_id, done);
      }
    }
  }

  // ------------------------------------------------------------ measured state
  private fromLevels(input: DirectorInput, out: Candidate[]): void {
    for (const [junction, level] of Object.entries(input.junctionLevels)) {
      const before = this.lastLevels[junction];
      const now = LEVEL_ORDER[level.toUpperCase()];
      const prev = before === undefined ? undefined : LEVEL_ORDER[before.toUpperCase()];
      if (prev !== undefined && now !== undefined && now < prev) {
        out.push({
          key: `state:level:${junction}:${before}>${level}:${Math.floor(input.simTimeS)}`,
          agent: "traffic_mind", priority: "important", messageId: "tm.congestion_reduced",
          params: { junction, ...levelParams(level) }, simTimeS: input.simTimeS, source: "state",
        });
      }
    }
    this.lastLevels = { ...input.junctionLevels };
  }

  private state(messageId: string, agent: VoiceAgent, priority: VoicePriority, simTimeS: number | null, keySuffix: string): Candidate {
    return { key: `state:${keySuffix}`, agent, priority, messageId, params: {}, simTimeS, source: "state" };
  }
}