import { Ambulance } from "lucide-react";
import type { EmergencyVehicle, OrchestratorDecision, VehicleSnapshot } from "../lib/types";
import { clock, EMPTY, num } from "../lib/format";
import { Panel } from "./Panel";
import { StatusPill } from "./StatusPill";

interface Props {
  vehicle: EmergencyVehicle | null;
  snapshot: VehicleSnapshot | null;
  decision: OrchestratorDecision | null;
}

function actionSummary(decision: OrchestratorDecision | null, vehicleId: string): {
  label: string;
  tone: "good" | "bad" | "warn" | "info" | "neutral";
  detail: string;
} {
  const action = decision?.signal_actions.find((item) => item.emergency_vehicle_id === vehicleId);
  if (!action) {
    return {
      label: "No matching action",
      tone: "neutral",
      detail: "No signal action for this ambulance is present in the retained decisions.",
    };
  }
  const outcome = action.validation?.outcome;
  if (action.status === "APPLIED" && action.kind === "RESTORE_PHASE") {
    return { label: "Restore applied", tone: "good", detail: action.validation?.message ?? action.reason };
  }
  if (action.status === "APPLIED") {
    return { label: "Applied to SUMO", tone: "good", detail: action.validation?.message ?? action.reason };
  }
  if (outcome === "REJECT" || action.status === "REJECTED") {
    return { label: "Rejected by validator", tone: "bad", detail: action.validation?.message ?? action.reason };
  }
  if (outcome === "DEFER" || action.status === "DEFERRED") {
    return { label: "Deferred", tone: "warn", detail: action.validation?.message ?? action.reason };
  }
  if (action.status === "APPROVED" || outcome === "ACCEPT") {
    return { label: "Approved, not applied", tone: "info", detail: action.validation?.message ?? action.reason };
  }
  return { label: "Proposed", tone: "neutral", detail: action.reason };
}

export function EmergencyCommandPanel({ vehicle, snapshot, decision }: Props) {
  const action = vehicle ? actionSummary(decision, vehicle.vehicle_id) : null;
  const upcomingTls = vehicle?.upcoming_tls?.[0];
  const nextTls = upcomingTls ?? vehicle?.current_tls ?? vehicle?.tls_id;
  const tlsLabel = upcomingTls ? "Next intersection"
    : vehicle?.current_tls ? "Current intersection" : "Target intersection";
  const route = snapshot?.route_edges.length ? snapshot.route_edges : vehicle?.route ?? [];
  const speed = snapshot?.speed_mps ?? vehicle?.speed_mps;

  return (
    <Panel
      title="Emergency command"
      subtitle="Live GreenCorridor and TraCI state"
      actions={vehicle ? <StatusPill tone="bad" dot>Active</StatusPill> : <StatusPill>Standby</StatusPill>}
    >
      {!vehicle ? (
        <p className="text-xs text-slate-500">No active GreenCorridor emergency vehicle is reported.</p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Ambulance className="h-4 w-4 shrink-0 text-red-600" aria-hidden />
            <span className="font-mono text-sm font-semibold text-slate-900">{vehicle.vehicle_id}</span>
            <span className="ml-auto font-mono text-[10px] text-slate-500">t={clock(snapshot?.sim_time_s ?? vehicle.timestamp_s)}</span>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
            <Field label="Speed" value={speed == null ? EMPTY : `${num(speed)} m/s`} />
            <Field label="Direction" value={snapshot ? `${snapshot.angle_deg.toFixed(0)}°` : EMPTY} />
            <Field label="Position (SUMO m)" value={snapshot ? `${snapshot.x.toFixed(1)}, ${snapshot.y.toFixed(1)}` : EMPTY} />
            <Field label={tlsLabel} value={nextTls ?? EMPTY} />
          </dl>

          <div>
            <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">
              {snapshot?.route_edges.length ? "Current SUMO route" : "GreenCorridor-reported route"}
            </p>
            {route.length ? (
              <p className="mt-1 break-all font-mono text-[10px] leading-relaxed text-slate-700">
                {route.join(" → ")}
              </p>
            ) : (
              <p className="mt-1 text-xs text-slate-500">Route not reported by either source.</p>
            )}
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Priority status</span>
              {action && <StatusPill tone={action.tone}>{action.label}</StatusPill>}
              {!action && <StatusPill>{actionSummary(null, vehicle.vehicle_id).label}</StatusPill>}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
              {action?.detail ?? actionSummary(null, vehicle.vehicle_id).detail}
            </p>
          </div>

          <div className="border-t border-slate-200 pt-2">
            <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Latest matching decision</p>
            {decision ? (
              <>
                <p className="mt-1 font-mono text-[10px] text-slate-500">
                  {decision.decision_type} · t={clock(decision.timestamp_s)}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-700">
                  {decision.explanation || "No decision explanation was reported."}
                </p>
              </>
            ) : (
              <p className="mt-1 text-xs text-slate-500">No matching decision is present in the retained decision history.</p>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-500">{label}</dt>
      <dd className="mt-0.5 truncate font-mono text-slate-800" title={value}>{value}</dd>
    </div>
  );
}
