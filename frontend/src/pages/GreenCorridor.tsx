import { useState } from "react";
import { Ambulance, Clock, ShieldCheck, ShieldX, Siren, Timer } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { actionStage, activeEmergencyVehicles } from "../lib/derive";
import { EMPTY, clock, duration, int, isNumber, metres, priorityLabel, titleCase } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { AsyncSection, EmptyState } from "../components/AsyncState";
import { EmergencyCenter } from "../components/EmergencyCenter";
import { EmergencyEventTimeline } from "../components/EmergencyEventTimeline";
import { MetricCard } from "../components/ui/MetricCard";
import { StatusBadge } from "../components/ui/StatusBadge";
import { Fact } from "../components/ui/KeyValue";
import { LiveMap } from "../components/map/LiveMap";
import type { MapLayers, MapSelection } from "../components/map/layers";
import type { EmergencyVehicle } from "../lib/types";
import { VoiceAgentSection } from "../components/voice/VoiceAgentSection";

// The emergency view of the shared map: network, signals, emergency routes and vehicles; no congestion or parking clutter.
const EMERGENCY_LAYERS: MapLayers = { roads: true, congestion: false, signals: true, vehicles: true, emergency: true, parking: false };
const isDone = (v: EmergencyVehicle) => ["ARRIVED", "CLEARED"].includes(v.status.toUpperCase());

export function GreenCorridor() {
  const { emergency, cityState, status, decisions, metrics, loading, error, refresh } = useAppData();
  const [selection, setSelection] = useState<MapSelection>(null);

  // /emergency already splits live vehicles from recorded events; city-state is the fallback for the vehicle list.
  const vehicles = emergency.vehicles.length > 0 ? emergency.vehicles : cityState?.emergency_vehicles ?? [];
  const events = emergency.events;
  const active = activeEmergencyVehicles(vehicles, Boolean(status?.running && cityState?.simulation_running));
  const completed = vehicles.filter(isDone);

  const priorityDecisions = decisions.filter((d) => d.decision_type === "EMERGENCY_PRIORITY" || d.source_agent === "green_corridor");
  const priorityActions = priorityDecisions.flatMap((d) => d.signal_actions);
  const applied = priorityActions.filter((a) => actionStage(a) === "applied").length;
  const rejected = priorityActions.filter((a) => actionStage(a) === "rejected").length;
  const appliedWithout = metrics?.safety?.applied_without_valid_validation;

  return (
    <>
      <PageHeader
        title="GreenCorridor"
        subtitle="Emergency operations: detection, route tracking and safety-validated signal priority."
        meta={
          <>
            <StatusBadge tone={active.length ? "bad" : "good"} dot pulse={active.length > 0}>
              {active.length ? `${active.length} active emergency` : "No active emergency"}
            </StatusBadge>
            <StatusBadge tone={appliedWithout === 0 ? "good" : appliedWithout === undefined ? "neutral" : "bad"}>
              <ShieldCheck className="h-3 w-3" aria-hidden />
              Applied without VALID approval: {appliedWithout === undefined ? EMPTY : appliedWithout}
            </StatusBadge>
          </>
        }
      />

      <AsyncSection loading={loading && !emergency && !cityState} error={error && !cityState ? error : null} onRetry={refresh}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Active emergencies" icon={Ambulance} tone={active.length ? "bad" : "good"} value={int(active.length)} hint="Reported by GreenCorridor" />
            <MetricCard label="Completed journeys" icon={ShieldCheck} value={int(completed.length)} hint="Status ARRIVED or CLEARED" />
            <MetricCard label="Priority requests" icon={Siren} value={int(priorityDecisions.length)} hint="Emergency-priority decisions" />
            <MetricCard label="Actions applied" icon={ShieldCheck} tone={applied ? "good" : "default"} value={int(applied)} hint="Validated, then sent to SUMO" />
            <MetricCard label="Actions rejected" icon={ShieldX} tone={rejected ? "warn" : "default"} value={int(rejected)} hint="Refused by the safety validator" />
            <MetricCard label="Priority response" icon={Clock} value={duration(metrics?.emergency_priority_response_time_s)} unavailable={!isNumber(metrics?.emergency_priority_response_time_s)} hint="Request to green phase" />
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Panel
              className="xl:col-span-7"
              title="Emergency operations map"
              subtitle="Emergency vehicle, SUMO route and next priority junction"
              flush
            >
              <LiveMap layers={EMERGENCY_LAYERS} selection={selection} onSelect={setSelection} height="clamp(360px, 52vh, 540px)" className="border-t border-line" legend={false} />
            </Panel>

            <Panel
              className="xl:col-span-5"
              title="Emergency vehicles"
              subtitle="Active and finished journeys"
              actions={<StatusBadge tone={active.length ? "bad" : "good"} dot>{active.length} active</StatusBadge>}
            >
              {vehicles.length === 0 ? (
                <EmptyState compact title="No emergency vehicles reported" description="GreenCorridor publishes a vehicle only when an emergency is detected in the simulation. Nothing is mocked here." />
              ) : (
                <ul className="max-h-[27rem] space-y-3 overflow-y-auto pr-1">
                  {vehicles.map((v) => (
                    <li key={v.vehicle_id} className="rounded-xl border border-line bg-surface-2 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2"><Siren className="h-4 w-4 text-bad" aria-hidden /><span className="font-mono text-sm font-semibold text-ink">{v.vehicle_id}</span></span>
                        <span className="flex items-center gap-1.5">
                          <StatusBadge tone="bad">{priorityLabel(v.priority)}</StatusBadge>
                          <StatusBadge tone={isDone(v) ? "good" : "warn"}>{titleCase(v.status)}</StatusBadge>
                        </span>
                      </div>
                      <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2">
                        <Fact label="Sim time" value={clock(v.timestamp_s)} />
                        <Fact label="Target junction" value={v.tls_id ?? EMPTY} />
                        <Fact label="Distance" value={metres(v.distance_m)} />
                        <Fact label="ETA" value={duration(v.eta_s)} />
                        <Fact label="Route edges" value={int(v.route.length)} />
                        <Fact label="Event" value={v.event_id} />
                      </dl>
                      {v.route.length > 0 && <p className="mt-2 break-all font-mono text-[11px] leading-relaxed text-muted">{v.route.join(" → ")}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <VoiceAgentSection agent="green_corridor" />

          <EmergencyCenter
            vehicles={vehicles}
            events={events}
            decisions={decisions}
            signals={cityState?.signals}
            signalHistory={cityState?.signal_history ?? []}
            metrics={metrics}
          />

          <EmergencyEventTimeline vehicles={vehicles} events={events} decisions={decisions} signalHistory={cityState?.signal_history ?? []} />

          <Panel title="Priority requests and approvals" subtitle="Emergency-priority decisions" actions={<StatusBadge tone="info">{priorityDecisions.length}</StatusBadge>}>
            {priorityDecisions.length === 0 ? (
              <EmptyState compact title="No priority requests yet" description="A request appears once GreenCorridor raises an emergency event and the orchestrator evaluates it." />
            ) : (
              <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {priorityDecisions.slice(0, 40).map((d) => (
                  <li key={d.decision_id} className="rounded-xl border border-line bg-surface-2 p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge tone={d.applied ? "good" : d.validation?.status === "REJECTED" ? "bad" : "neutral"}>
                        {d.applied ? "Applied" : d.validation?.status === "REJECTED" ? "Rejected" : "Not applied"}
                      </StatusBadge>
                      {d.validation && <StatusBadge tone={d.validation.valid ? "good" : "bad"}>{titleCase(d.validation.status)}</StatusBadge>}
                      <span className="ml-auto font-mono text-[11px] text-muted">t = {clock(d.timestamp_s)}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-snug text-ink">{d.explanation || "No explanation recorded."}</p>
                    {d.signal_actions.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5">
                        {d.signal_actions.map((a) => (
                          <li key={a.action_id} className="font-mono text-[11px] text-muted">
                            {a.tls_id} · {a.kind ?? a.action_type} · {a.duration_s != null ? `${a.duration_s.toFixed(0)} s` : EMPTY}
                            {a.emergency_vehicle_id ? ` · ${a.emergency_vehicle_id}` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                    {d.validation?.reasons.length ? <p className={`mt-1 text-[11px] ${d.validation.valid ? "text-muted" : "text-warn"}`}>{d.validation.reasons.join(" · ")}</p> : null}
                    {d.rejected_reason && <p className="mt-1 text-[11px] text-bad">{d.rejected_reason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <p className="flex items-start gap-1.5 text-[11px] text-muted">
            <Timer className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
            Vehicles come from /emergency (city-state as fallback). Applied and rejected counts are per signal action; travel and response times are read from /metrics and shown as a dash when the backend reports none.
          </p>
        </div>
      </AsyncSection>
    </>
  );
}