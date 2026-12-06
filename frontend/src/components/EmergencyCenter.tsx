import { useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import networkJson from "../data/network.json";
import type {
  EmergencyVehicle, NetworkData, OrchestratorDecision, OrchestratorEvent, SignalSnapshot,
  SignalTransitionSnapshot, SystemMetrics,
} from "../lib/types";
import { actionStage, allActions, approachesFor, preemptionStages, safetyCounts, STAGE_LABEL } from "../lib/derive";
import { Panel } from "./Panel";
import { StatusPill } from "./StatusPill";
import { EmptyBlock } from "./AsyncState";
import { IntersectionDiagram } from "./IntersectionDiagram";
import { PreemptionTimeline } from "./PreemptionTimeline";
import { duration, int } from "../lib/format";

const network = networkJson as unknown as NetworkData;

interface Props {
  vehicles: EmergencyVehicle[];
  events: OrchestratorEvent[];
  decisions: OrchestratorDecision[];
  signals: Record<string, SignalSnapshot> | undefined;
  signalHistory: SignalTransitionSnapshot[];
  metrics: SystemMetrics | null;
}

/** Route progress, preemption stages, live intersection and safety counters for the active emergency vehicle. */
export function EmergencyCenter({ vehicles, events, decisions, signals, signalHistory, metrics }: Props) {
  // Prefer a vehicle that is still driving; otherwise review the most recent one that has arrived.
  const isDone = (v: EmergencyVehicle) => ["ARRIVED", "CLEARED"].includes(v.status.toUpperCase());
  const vehicle = vehicles.find((v) => !isDone(v)) ?? vehicles[vehicles.length - 1];
  const finished = vehicle ? isDone(vehicle) : false;
  const tlsOnRoute = useMemo(() => {
    if (!vehicle) return [] as string[];
    const seen = new Set<string>();
    const fromEvents = events
      .filter((e) => e.event_type === "SIGNAL_PRIORITY_REQUEST" && e.payload?.vehicle_id === vehicle.vehicle_id && e.payload?.tls_id)
      .map((e) => String(e.payload.tls_id));
    for (const t of [...fromEvents, ...(vehicle.active_priority_tls ?? []), ...(vehicle.current_tls ? [vehicle.current_tls] : []), ...(vehicle.upcoming_tls ?? [])]) seen.add(t);
    return [...seen];
  }, [vehicle, events]);
  const [picked, setPicked] = useState<string | null>(null);
  const tls = picked && tlsOnRoute.includes(picked) ? picked : tlsOnRoute[0] ?? null;

  const counts = safetyCounts(decisions);
  // Prefer the backend's own counter (over all retained decisions); fall back to the dashboard window.
  const appliedWithout = metrics?.safety?.applied_without_valid_validation ?? counts.appliedWithoutAccept;
  const rejectedActions = decisions.flatMap((d) => d.signal_actions).filter((a) => actionStage(a) === "rejected");
  const recentRejected = rejectedActions.slice(0, 6);

  // For a finished journey the current signal state is not the state during the pass, so the diagram stays conceptual.
  const approaches = vehicle && tls && !finished ? approachesFor(tls, signals?.[tls], network, vehicle) : null;
  const stages = vehicle && tls
    ? preemptionStages(vehicle, tls, events, decisions, signals?.[tls], approaches, signalHistory)
    : [];

  return (
    <div className="space-y-4">
      <Panel
        title="Safety monitoring"
        subtitle="Counted over the signal actions in the decisions currently retained by the orchestrator"
        actions={<StatusPill tone={appliedWithout === 0 ? "good" : "bad"} dot>{appliedWithout === 0 ? "No unvalidated actions applied" : "Unvalidated action detected"}</StatusPill>}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Counter label="Validated (ACCEPT)" value={metrics?.safety?.validated_actions ?? counts.validated} />
          <Counter label="Rejected" value={metrics?.safety?.rejected_actions ?? counts.rejected} />
          <Counter label="Applied to simulation" value={metrics?.safety?.applied_actions ?? counts.applied} />
          <Counter label="Applied without VALID approval" value={appliedWithout} tone={appliedWithout === 0 ? "ok" : "bad"} />
        </div>
        <p className="mt-3 flex items-start gap-2 rounded-md border border-line bg-brand-soft p-3 text-sm font-medium text-ink">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
          Emergency priority never bypasses traffic safety validation.
        </p>
        <p className="mt-2 text-[11px] text-muted">
          This describes the simulation only; it is not a safety guarantee for real traffic signals.
          {metrics?.green_audit && metrics.green_audit.max_green_emergency_s != null &&
            ` Longest green measured from SUMO under emergency: ${metrics.green_audit.max_green_emergency_s} s; over the cap: ${metrics.green_audit.over_emergency_cap.length}.`}
        </p>
        {recentRejected.length > 0 && (
          <div className="mt-3">
            <p className="stat-label">Recent rejections (reason from the validator)</p>
            <ul className="mt-1 space-y-1 text-xs text-ink">
              {recentRejected.map((a) => (
                <li key={a.action_id} className="rounded border border-line bg-surface p-2">
                  <span className="font-mono">{a.tls_id} · {a.kind ?? a.action_type}</span>
                  <span className="ml-2 text-muted">{a.validation?.message ?? "no reason recorded"}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      {!vehicle ? (
        <Panel title="Safe intersection preemption" subtitle="Appears once an emergency vehicle has been reported">
          <EmptyBlock title="No active emergency" description="The preemption timeline and intersection view are shown only for a real emergency vehicle reported by GreenCorridor." />
        </Panel>
      ) : (
        <>
          <Panel title="Emergency route" subtitle={`${vehicle.vehicle_id}${finished ? " · journey finished (review)" : ""} · junctions with a priority request`}>
            <ol className="flex flex-wrap items-center gap-2" aria-label="Junctions on the emergency route">
              {tlsOnRoute.map((t) => {
                const active = (vehicle.active_priority_tls ?? []).includes(t);
                const current = vehicle.current_tls === t;
                const eta = vehicle.upcoming_eta_s?.[t];
                return (
                  <li key={t}>
                    <button type="button" onClick={() => setPicked(t)} aria-pressed={t === tls}
                      className={`chip ${t === tls ? "border-brand bg-brand-soft text-brand" : "border-line bg-surface text-ink"}`}>
                      {t}{finished ? " · passed" : current ? " · current" : active ? " · priority requested" : " · upcoming"}{eta != null ? ` · ETA ${duration(eta)}` : ""}
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="mt-2 text-[11px] text-muted">Select a junction to see its signal state and preemption stages. Roads: {int(vehicle.route.length)} segments.</p>
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Four-way intersection" subtitle={tls ? `Junction ${tls}${finished ? " · review of a finished journey" : ""}` : "No junction selected"}>
              {tls && (
                <IntersectionDiagram
                  junctionId={tls}
                  approaches={approaches}
                  phaseKind={signals?.[tls]?.phase_kind}
                  remainingS={signals?.[tls]?.remaining_s}
                />
              )}
            </Panel>
            <Panel title="Safe intersection preemption" subtitle={tls ? `Stages for ${vehicle.vehicle_id} at ${tls}, marked from returned data` : undefined}>
              <PreemptionTimeline stages={stages} />
              <p className="mt-2 text-[11px] text-muted">
                Stages the backend does not expose are shown as “not available” instead of being assumed.
              </p>
            </Panel>
          </div>

          {tls && (
            <Panel title="Signal actions at this junction" subtitle="Recommendation, approval and application are kept separate">
              <ul className="space-y-1.5 text-xs">
                {allActions(decisions).filter((a) => a.tls_id === tls).slice(0, 10).map((a) => {
                  const stage = actionStage(a);
                  return (
                    <li key={a.action_id} className="flex flex-wrap items-center gap-2 rounded border border-line bg-surface p-2">
                      <StatusPill tone={stage === "applied" ? "good" : stage === "rejected" ? "bad" : stage === "approved" ? "info" : "neutral"}>{STAGE_LABEL[stage]}</StatusPill>
                      <span className="font-mono text-ink">{a.kind ?? a.action_type}</span>
                      <span className="text-muted">{a.validation?.message || a.reason}</span>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function Counter({ label, value, tone }: { label: string; value: number; tone?: "ok" | "bad" }) {
  return (
    <div className="rounded-md border border-line bg-surface p-3">
      <p className="stat-label">{label}</p>
      <p className={`stat-value ${tone === "ok" ? "text-ok" : tone === "bad" ? "text-bad" : ""}`}>{int(value)}</p>
    </div>
  );
}