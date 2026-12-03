import { useState } from "react";
import { Car, CircleParking, Gauge, Search, TrendingUp, Activity } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { Panel } from "../components/Panel";
import { StatCard } from "../components/StatCard";
import { StatusPill } from "../components/StatusPill";
import { AsyncSection, EmptyBlock } from "../components/AsyncState";
import { Gauge as GaugeChart } from "../components/charts/Gauge";
import { OccupancyChart } from "../components/charts/OccupancyChart";
import { EMPTY, duration, int, isNumber, pct, titleCase } from "../lib/format";

function zoneTone(status: string): "good" | "warn" | "bad" | "neutral" {
  const value = status.toUpperCase();
  if (value === "AVAILABLE" || value === "FREE" || value === "OPEN") return "good";
  if (value === "FULL" || value === "CLOSED") return "bad";
  if (value === "LIMITED" || value === "BUSY") return "warn";
  return "neutral";
}

export function ParkSense() {
  const { parking, cityState, decisions, events, metrics, loading, error, refresh } = useAppData();

  const state = parking?.parking ?? cityState?.parking ?? null;
  const zones = state?.zones ?? [];
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const selectedZone = zones.find((zone) => zone.zone_id === selectedZoneId) ?? null;

  const parkingDecisions = decisions.filter(
    (decision) => decision.decision_type === "PARKING_RECOMMENDATION" || decision.source_agent === "park_sense"
  );

  // Recommendations are carried on the decisions themselves; there is no
  // standalone recommendations endpoint.
  const recommendations = parkingDecisions
    .flatMap((decision) =>
      decision.parking_recommendations.map((rec) => ({
        ...rec,
        decisionId: decision.decision_id,
        timestamp: decision.timestamp_s,
        applied: decision.applied,
        explanation: decision.explanation,
      }))
    )
    .sort((a, b) => b.timestamp - a.timestamp);

  const occupancy = parking?.occupancy_pct ?? state?.overall_occupancy_pct ?? null;
  const parkingEvents = events
    .filter((event) => event.event_type.startsWith("PARKING_"))
    .sort((a, b) => b.timestamp_s - a.timestamp_s)
    .slice(0, 10);
  const currentDemand = state?.current_demand_summary ?? {};

  return (
    <div className="space-y-4">
      <AsyncSection loading={loading && !parking && !cityState} error={error && !cityState ? error : null} onRetry={refresh}>
        <div className="space-y-4">
          {error && cityState && (
            <p role="status" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Parking refresh failed; showing the last successful simulation snapshot.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Overall occupancy"
              value={pct(occupancy)}
              icon={Gauge}
              tone={isNumber(occupancy) ? (occupancy >= 90 ? "bad" : occupancy >= 70 ? "warn" : "good") : "default"}
              unavailable={!isNumber(occupancy)}
              hint="ParkSense"
            />
            <StatCard
              label="Total capacity"
              value={int(state?.total_capacity)}
              icon={CircleParking}
              unavailable={!isNumber(state?.total_capacity)}
            />
            <StatCard
              label="Occupied bays"
              value={int(state?.total_occupied)}
              icon={Car}
              unavailable={!isNumber(state?.total_occupied)}
            />
            <StatCard
              label="Available bays"
              value={int(state?.total_available)}
              icon={CircleParking}
              tone={isNumber(state?.total_available) && state.total_available === 0 ? "bad" : "good"}
              unavailable={!isNumber(state?.total_available)}
            />
            <StatCard
              label="Search time"
              value={duration(parking?.search_time_s ?? metrics?.parking_search_time_s)}
              icon={Search}
              unavailable={!isNumber(parking?.search_time_s ?? metrics?.parking_search_time_s)}
              hint="GET /metrics"
            />
            <StatCard
              label="Recommendations"
              value={int(recommendations.length)}
              icon={TrendingUp}
              hint="From the decision log"
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Panel className="xl:col-span-2" title="Measured zone occupancy" subtitle="SUMO parking-area vehicle counts">
              <OccupancyChart zones={zones} height={260} />
            </Panel>

            <Panel title="Current demand" subtitle="Derived from measured occupancy; no validated live forecast">
              <div className="flex flex-col items-center justify-center gap-4 py-2">
                <GaugeChart value={occupancy} label="Occupied" unit="%" invert />
                <dl className="w-full space-y-2 text-xs">
                  <Row label="Simulation time" value={state ? `${state.timestamp_s.toFixed(0)} s` : EMPTY} />
                  <Row label="Simulation" value={cityState?.simulation_running ? "Running" : cityState ? "Stopped / last snapshot" : "Unavailable"} />
                  <Row label="Zones reporting" value={int(zones.length)} />
                  <Row label="Capacity" value={int(state?.total_capacity)} />
                  <Row label="Occupied" value={int(state?.total_occupied)} />
                  <Row label="Available" value={int(state?.total_available)} />
                  <Row label="Low / medium / high" value={`${currentDemand.Low ?? 0} / ${currentDemand.Medium ?? 0} / ${currentDemand.High ?? 0}`} />
                </dl>
                <p className="w-full rounded-md border border-blue-100 bg-blue-50 p-2 text-[11px] leading-relaxed text-blue-900">
                  The current scenario reports occupancy by parking area only. Individual stall occupancy and a reliable live demand forecast are unavailable.
                </p>
              </div>
            </Panel>
          </div>

          <Panel
            title="Parking zone layouts"
            subtitle="Measured SUMO parking-area occupancy · no stall-level feed"
            actions={<StatusPill tone="info">{zones.length} zones</StatusPill>}
          >
            {zones.length === 0 ? (
              <EmptyBlock
                title="No parking zones reported"
                description="ParkSense samples zone occupancy during each control cycle after the simulation starts."
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {zones.map((zone) => {
                  const selected = selectedZoneId === zone.zone_id;
                  return (
                    <button
                      key={zone.zone_id}
                      type="button"
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        selected ? "border-blue-400 bg-blue-50" : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                      onClick={() => setSelectedZoneId(selected ? null : zone.zone_id)}
                      aria-pressed={selected}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">{zone.name || EMPTY}</p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-500">{zone.zone_id}</p>
                        </div>
                        <StatusPill tone={zoneTone(zone.status)}>{titleCase(zone.status)}</StatusPill>
                      </div>
                      <div className="mt-3 flex items-center justify-between text-[11px] text-slate-600">
                        <span>Measured occupancy</span>
                        <span className="font-mono">{pct(zone.occupancy_pct)}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full transition-[width] duration-500 ${
                            zone.status === "FULL" ? "bg-rose-500" : zone.occupancy_pct >= 70 ? "bg-amber-500" : "bg-emerald-500"
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, zone.occupancy_pct))}%` }}
                        />
                      </div>
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                        <Metric label="Capacity" value={int(zone.capacity)} />
                        <Metric label="Occupied" value={int(zone.occupied)} />
                        <Metric label="Available" value={int(zone.available)} />
                      </dl>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>

          {selectedZone && (
            <Panel title={`${selectedZone.name} · ${selectedZone.zone_id}`} subtitle="Zone-level SUMO parking-area snapshot">
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div>
                  <div className="mb-2 flex items-center justify-between text-xs text-slate-600">
                    <span>Measured occupancy</span>
                    <span className="font-mono">{int(selectedZone.occupied)} / {int(selectedZone.capacity)}</span>
                  </div>
                  <div className="h-3 overflow-hidden rounded-full bg-slate-100">
                    <div className={`h-full transition-[width] duration-500 ${
                      selectedZone.status === "FULL" ? "bg-rose-500" : selectedZone.occupancy_pct >= 70 ? "bg-amber-500" : "bg-emerald-500"
                    }`} style={{ width: `${Math.min(100, Math.max(0, selectedZone.occupancy_pct))}%` }} />
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    {int(selectedZone.available)} available · {pct(selectedZone.occupancy_pct)} occupied · individual stall states are not supplied by SUMO.
                  </p>
                </div>
                <StatusPill tone={zoneTone(selectedZone.status)}>{titleCase(selectedZone.status)}</StatusPill>
              </div>
            </Panel>
          )}

          <Panel
            title="Recommendations"
            subtitle="parking_recommendations on ParkSense decisions"
            actions={<StatusPill tone="info">{recommendations.length}</StatusPill>}
          >
            {recommendations.length === 0 ? (
              <EmptyBlock
                title="No recommendations yet"
                description="A recommendation is only listed when the orchestrator actually produced one. Nothing is generated client-side."
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {recommendations.slice(0, 24).map((rec, index) => (
                  <article
                    key={`${rec.decisionId}-${rec.zone_id}-${index}`}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{rec.name || rec.zone_id}</p>
                        <p className="font-mono text-[10px] text-slate-500">{rec.zone_id}</p>
                      </div>
                      <StatusPill tone={rec.applied ? "good" : "neutral"}>
                        {rec.applied ? "Applied" : "Logged"}
                      </StatusPill>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                      <Metric label="Score" value={rec.score.toFixed(2)} />
                      <Metric label="Free" value={int(rec.available)} />
                      <Metric label="Occ." value={pct(rec.occupancy_pct, 0)} />
                    </div>
                    <p className="mt-2 text-[11px] leading-snug text-slate-500">{rec.reason || rec.explanation || EMPTY}</p>
                  </article>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Parking activity" subtitle="Actual ParkSense and SUMO occupancy events"
            actions={<StatusPill tone={cityState?.simulation_running ? "good" : "neutral"} dot>
              {cityState?.simulation_running ? "Live" : "Last snapshot"}
            </StatusPill>}>
            {parkingEvents.length === 0 ? (
              <EmptyBlock title="No parking activity recorded" description="Vehicle entries and exits appear after ParkSense observes a change in a SUMO parking area." />
            ) : (
              <ol className="divide-y divide-slate-100">
                {parkingEvents.map((event) => {
                  const payload = event.payload;
                  const vehicle = typeof payload.vehicle_id === "string" ? payload.vehicle_id : null;
                  const zone = typeof payload.zone_id === "string" ? payload.zone_id : null;
                  return (
                    <li key={event.event_id} className="flex items-start gap-3 py-2.5">
                      <span className="mt-0.5 rounded-full bg-blue-50 p-1.5 text-blue-700"><Activity className="h-3.5 w-3.5" aria-hidden /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-slate-800">{parkingEventLabel(event.event_type)}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {zone ? `Zone ${zone}` : "Parking system"}{vehicle ? ` · vehicle ${vehicle}` : ""}
                        </p>
                      </div>
                      <time className="shrink-0 font-mono text-[10px] text-slate-500">sim {event.timestamp_s.toFixed(0)} s</time>
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>
      </AsyncSection>
    </div>
  );
}

function parkingEventLabel(type: string): string {
  const labels: Record<string, string> = {
    PARKING_VEHICLE_ENTERED: "Vehicle entered parking zone",
    PARKING_VEHICLE_LEFT: "Vehicle left parking zone",
    PARKING_OCCUPANCY_CHANGED: "Parking occupancy changed",
    PARKING_DEMAND_ALERT: "Parking demand threshold reached",
    PARKING_ZONE_FULL: "Parking zone became full",
    PARKING_AVAILABILITY_INCREASED: "Parking availability increased",
    PARKING_RECOMMENDATION_GENERATED: "ParkSense generated a recommendation",
  };
  return labels[type] ?? titleCase(type.replace(/_/g, " "));
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-mono text-slate-700">{value}</dd>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-white px-1.5 py-1">
      <p className="text-[9px] uppercase tracking-[0.1em] text-slate-500">{label}</p>
      <p className="font-mono text-xs text-slate-800">{value}</p>
    </div>
  );
}