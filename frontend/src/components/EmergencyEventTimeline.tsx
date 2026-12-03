import { Activity, ShieldCheck, Siren } from "lucide-react";
import type {
  EmergencyVehicle, OrchestratorDecision, OrchestratorEvent, SignalTransitionSnapshot,
} from "../lib/types";
import { actionStage, STAGE_LABEL } from "../lib/derive";
import { clock } from "../lib/format";
import { EmptyBlock } from "./AsyncState";
import { Panel } from "./Panel";
import { StatusPill } from "./StatusPill";

interface Props {
  vehicles: EmergencyVehicle[];
  events: OrchestratorEvent[];
  decisions: OrchestratorDecision[];
  signalHistory: SignalTransitionSnapshot[];
}

interface Entry {
  id: string;
  time: number;
  category: "event" | "decision" | "signal";
  title: string;
  status: string;
  detail: string;
}

export function EmergencyEventTimeline({ vehicles, events, decisions, signalHistory }: Props) {
  const vehicleIds = new Set(vehicles.map((vehicle) => vehicle.vehicle_id));
  const tlsIds = new Set<string>();

  for (const vehicle of vehicles) {
    for (const tls of [
      ...(vehicle.upcoming_tls ?? []),
      ...(vehicle.active_priority_tls ?? []),
      ...(vehicle.current_tls ? [vehicle.current_tls] : []),
      ...(vehicle.tls_id ? [vehicle.tls_id] : []),
    ]) tlsIds.add(tls);
  }
  for (const event of events) {
    if (typeof event.payload?.vehicle_id === "string" && vehicleIds.has(event.payload.vehicle_id)
        && typeof event.payload?.tls_id === "string") tlsIds.add(event.payload.tls_id);
  }
  for (const decision of decisions) {
    for (const action of decision.signal_actions) {
      if (action.emergency_vehicle_id && vehicleIds.has(action.emergency_vehicle_id)) tlsIds.add(action.tls_id);
    }
  }

  const entries: Entry[] = [];
  for (const event of events) {
    const vehicleId = typeof event.payload?.vehicle_id === "string" ? event.payload.vehicle_id : null;
    const tlsId = typeof event.payload?.tls_id === "string" ? event.payload.tls_id : null;
    if (vehicleId ? !vehicleIds.has(vehicleId) : !(tlsId && tlsIds.has(tlsId))) continue;
    const details = [
      vehicleId ? `vehicle ${vehicleId}` : null,
      tlsId ? `junction ${tlsId}` : null,
      typeof event.payload?.state === "string" ? `request ${event.payload.state}` : null,
      event.error ? `error: ${event.error}` : null,
    ].filter((value): value is string => Boolean(value));
    entries.push({
      id: `event-${event.event_id}`,
      time: event.timestamp_s,
      category: "event",
      title: event.event_type,
      status: event.status,
      detail: details.join(" · ") || event.source_agent,
    });
  }

  for (const decision of decisions) {
    for (const action of decision.signal_actions) {
      if (!action.emergency_vehicle_id || !vehicleIds.has(action.emergency_vehicle_id)) continue;
      const stage = actionStage(action);
      entries.push({
        id: `action-${action.action_id}`,
        time: action.applied_at_s ?? decision.timestamp_s,
        category: "decision",
        title: `${decision.decision_type} · ${action.kind ?? action.action_type}`,
        status: STAGE_LABEL[stage],
        detail: [
          `${action.tls_id} · ${action.emergency_vehicle_id}`,
          action.validation
            ? `validator ${action.validation.outcome}: ${action.validation.message}`
            : "No validator result recorded.",
          decision.explanation,
        ].filter(Boolean).join(" · "),
      });
    }
  }

  for (const transition of signalHistory) {
    if (!tlsIds.has(transition.tls_id)) continue;
    entries.push({
      id: `signal-${transition.tls_id}-${transition.sim_time_s}-${transition.phase_index}-${transition.emergency_locked}`,
      time: transition.sim_time_s,
      category: "signal",
      title: `${transition.tls_id} · ${transition.phase_kind.replace("_", " ")} phase`,
      status: transition.emergency_locked ? "Emergency lock observed" : "Signal state observed",
      detail: [
        transition.state ? `SUMO state ${transition.state}` : "Raw SUMO state unavailable.",
        `phase ${transition.phase_index}`,
      ].join(" · "),
    });
  }

  const recent = entries.sort((a, b) => b.time - a.time).slice(0, 40);

  return (
    <Panel
      title="Live emergency timeline"
      subtitle="GreenCorridor events, validated actions, and observed SUMO signal transitions"
      actions={<StatusPill tone={recent.length ? "info" : "neutral"}>{recent.length} records</StatusPill>}
    >
      {recent.length === 0 ? (
        <EmptyBlock title="No emergency timeline records" description="Timeline entries appear only when the backend reports an emergency event, decision, or observed signal transition." />
      ) : (
        <ol className="max-h-[34rem] space-y-0 overflow-y-auto pr-1" aria-label="GreenCorridor emergency event timeline">
          {recent.map((entry) => {
            const Icon = entry.category === "event" ? Siren : entry.category === "decision" ? ShieldCheck : Activity;
            const tone = entry.status.includes("Rejected") ? "bad"
              : entry.status.includes("Applied") ? "good"
                : entry.status.includes("Deferred") ? "warn" : "neutral";
            return (
              <li key={entry.id} className="flex gap-3 border-b border-slate-100 py-2.5 last:border-0">
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${entry.category === "event" ? "text-red-600" : "text-slate-500"}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-500">t={clock(entry.time)}</span>
                    <span className="text-xs font-semibold text-slate-800">{entry.title}</span>
                    <StatusPill tone={tone}>{entry.status}</StatusPill>
                  </div>
                  <p className="mt-1 break-words text-[11px] leading-relaxed text-slate-600">{entry.detail}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
