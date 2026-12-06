import { Cpu, CircleParking, Route as RouteIcon, ShieldCheck, ShieldX, Siren, TrafficCone, TrendingUp, type LucideIcon } from "lucide-react";
import type { TimelineItem } from "../components/ui/EventTimeline";
import type { PillTone } from "../components/ui/StatusBadge";
import type { OrchestratorDecision, OrchestratorEvent } from "./types";
import { agentLabel, clock, titleCase } from "./format";

interface EventMeta {
  label: string;
  icon: LucideIcon;
  tone: PillTone;
}

/** Human labels for the event types the backend emits. Unknown types fall back to a title-cased name. */
const EVENT_META: Record<string, EventMeta> = {
  CONGESTION_DETECTED: { label: "Congestion detected", icon: TrafficCone, tone: "warn" },
  CONGESTION_PREDICTED: { label: "Congestion predicted (model)", icon: TrendingUp, tone: "info" },
  EMERGENCY_DETECTED: { label: "Emergency vehicle detected", icon: Siren, tone: "bad" },
  EMERGENCY_ROUTE_UPDATE: { label: "Emergency route updated", icon: RouteIcon, tone: "bad" },
  SIGNAL_PRIORITY_REQUEST: { label: "Emergency priority requested", icon: Siren, tone: "bad" },
  PARKING_OCCUPANCY_CHANGED: { label: "Parking occupancy updated", icon: CircleParking, tone: "accent" },
  PARKING_DEMAND_ALERT: { label: "Parking demand alert", icon: CircleParking, tone: "warn" },
  PARKING_VEHICLE_ENTERED: { label: "Vehicle entered parking", icon: CircleParking, tone: "neutral" },
  PARKING_VEHICLE_LEFT: { label: "Vehicle left parking", icon: CircleParking, tone: "neutral" },
  PARKING_ZONE_FULL: { label: "Parking zone full", icon: CircleParking, tone: "warn" },
  PARKING_AVAILABILITY_INCREASED: { label: "Parking availability increased", icon: CircleParking, tone: "good" },
  PARKING_RECOMMENDATION_GENERATED: { label: "Parking recommendation generated", icon: CircleParking, tone: "accent" },
};

export function eventMeta(type: string): EventMeta {
  return EVENT_META[type] ?? { label: titleCase(type), icon: Cpu, tone: "neutral" };
}

const PAYLOAD_KEYS = ["junction_id", "tls_id", "zone_id", "vehicle_id", "edge_id", "level", "predicted_level", "occupancy_pct", "eta_s"];

/** A short, real description built from fields actually present in the event payload. */
export function summarizePayload(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of PAYLOAD_KEYS) {
    const value = payload[key];
    if (value === undefined || value === null || typeof value === "object") continue;
    parts.push(`${key.replace(/_/g, " ")} ${typeof value === "number" ? Number(value.toFixed(1)) : String(value)}`);
    if (parts.length === 3) break;
  }
  return parts.join(" · ");
}

const DECISION_LABEL: Record<string, string> = {
  EMERGENCY_PRIORITY: "Emergency priority decision",
  TRAFFIC_OPTIMIZATION: "Signal decision generated",
  PARKING_RECOMMENDATION: "Parking recommendation decision",
  NO_ACTION: "Decision: no action needed",
};

export function validationSummary(decision: OrchestratorDecision): { accepted: number; rejected: number; deferred: number } {
  let accepted = 0, rejected = 0, deferred = 0;
  for (const action of decision.signal_actions) {
    const outcome = action.validation?.outcome;
    if (outcome === "ACCEPT") accepted += 1;
    else if (outcome === "REJECT") rejected += 1;
    else if (outcome === "DEFER") deferred += 1;
  }
  return { accepted, rejected, deferred };
}

export interface ActivityEntry extends TimelineItem {
  sortKey: number;
}

/**
 * Merge real events and real decisions into one feed, newest first. A decision that carried signal actions
 * also yields a "Safety validation completed" line built from the validator's own outcomes. Nothing is invented.
 */
export function buildActivity(events: OrchestratorEvent[], decisions: OrchestratorDecision[], limit = 12): ActivityEntry[] {
  const entries: ActivityEntry[] = [];

  for (const event of events) {
    const meta = eventMeta(event.event_type);
    const failed = event.status === "REJECTED" || event.status === "FAILED";
    entries.push({
      id: `ev-${event.event_id}`,
      sortKey: event.timestamp_s + 0.001,
      time: `t = ${clock(event.timestamp_s)}`,
      title: meta.label,
      description: [agentLabel(event.source_agent), summarizePayload(event.payload), event.error].filter(Boolean).join(" · "),
      tone: failed ? "bad" : meta.tone,
      icon: meta.icon,
    });
  }

  for (const decision of decisions) {
    if (decision.decision_type === "NO_ACTION" && decision.signal_actions.length === 0) continue;
    const v = validationSummary(decision);
    entries.push({
      id: `dec-${decision.decision_id}`,
      sortKey: decision.timestamp_s + 0.002,
      time: `t = ${clock(decision.timestamp_s)}`,
      title: DECISION_LABEL[decision.decision_type] ?? titleCase(decision.decision_type),
      description: decision.explanation,
      tone: decision.rejected_reason ? "bad" : decision.applied ? "good" : "accent",
      icon: Cpu,
    });
    if (v.accepted + v.rejected + v.deferred > 0) {
      entries.push({
        id: `val-${decision.decision_id}`,
        sortKey: decision.timestamp_s + 0.003,
        time: `t = ${clock(decision.timestamp_s)}`,
        title: "Safety validation completed",
        description: `${v.accepted} accepted · ${v.rejected} rejected${v.deferred ? ` · ${v.deferred} deferred` : ""}`,
        tone: v.rejected > 0 ? "warn" : "good",
        icon: v.rejected > 0 ? ShieldX : ShieldCheck,
      });
    }
  }

  return entries.sort((a, b) => b.sortKey - a.sortKey).slice(0, limit);
}