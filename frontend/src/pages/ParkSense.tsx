import { useMemo, useState } from "react";
import { Car, CircleParking, Gauge, Search, TrendingUp } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { buildActivity } from "../lib/activity";
import { EMPTY, duration, int, isNumber, num, pct, titleCase } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { AsyncSection, EmptyState } from "../components/AsyncState";
import { MetricCard } from "../components/ui/MetricCard";
import { ChartCard } from "../components/ui/ChartCard";
import { DataTable, type Column } from "../components/ui/DataTable";
import { EventTimeline } from "../components/ui/EventTimeline";
import { KeyValue, KeyValueList } from "../components/ui/KeyValue";
import { ProvenanceBadge, StatusBadge, type PillTone } from "../components/ui/StatusBadge";
import { Gauge as GaugeChart } from "../components/charts/Gauge";
import { OccupancyChart } from "../components/charts/OccupancyChart";
import { LiveMap } from "../components/map/LiveMap";
import type { MapLayers, MapSelection } from "../components/map/layers";
import type { ParkingZone } from "../lib/types";
import { VoiceAgentSection } from "../components/voice/VoiceAgentSection";

const PARKING_LAYERS: MapLayers = { roads: true, congestion: false, signals: false, vehicles: false, emergency: false, parking: true };

function zoneTone(status: string): PillTone {
  const value = status.toUpperCase();
  if (value === "AVAILABLE" || value === "FREE" || value === "OPEN") return "good";
  if (value === "FULL" || value === "CLOSED") return "bad";
  if (value === "LIMITED" || value === "BUSY") return "warn";
  return "neutral";
}

const barTone = (zone: ParkingZone) => (zone.status === "FULL" ? "bg-bad" : zone.occupancy_pct >= 70 ? "bg-warn" : "bg-ok");

export function ParkSense() {
  const { parking, cityState, decisions, events, metrics, loading, error, refresh } = useAppData();
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);

  const state = parking?.parking ?? cityState?.parking ?? null;
  const zones = state?.zones ?? [];
  const selectedZone = zones.find((z) => z.zone_id === selectedZoneId) ?? null;
  const selection: MapSelection = selectedZoneId ? { type: "zone", id: selectedZoneId } : null;

  const parkingDecisions = decisions.filter((d) => d.decision_type === "PARKING_RECOMMENDATION" || d.source_agent === "park_sense");
  // Recommendations are carried on the decisions themselves; there is no standalone endpoint.
  const recommendations = useMemo(
    () =>
      parkingDecisions
        .flatMap((d) => d.parking_recommendations.map((rec) => ({ ...rec, decisionId: d.decision_id, timestamp: d.timestamp_s, applied: d.applied, explanation: d.explanation })))
        .sort((a, b) => b.timestamp - a.timestamp),
    [parkingDecisions]
  );

  const occupancy = parking?.occupancy_pct ?? state?.overall_occupancy_pct ?? null;
  const searchTime = parking?.search_time_s ?? metrics?.parking_search_time_s;
  const demand = state?.current_demand_summary ?? {};
  const running = Boolean(cityState?.simulation_running);
  const activity = useMemo(() => buildActivity(events.filter((e) => e.event_type.startsWith("PARKING_")), [], 12), [events]);

  const columns: Column<ParkingZone>[] = [
    { key: "name", header: "Zone", render: (z) => <span><span className="font-medium">{z.name || EMPTY}</span> <span className="font-mono text-[11px] text-muted">{z.zone_id}</span></span>, sortValue: (z) => z.name },
    { key: "status", header: "Status", render: (z) => <StatusBadge tone={zoneTone(z.status)}>{titleCase(z.status)}</StatusBadge> },
    { key: "occ", header: "Measured occupancy", align: "right", render: (z) => <span className="font-mono">{pct(z.occupancy_pct)}</span>, sortValue: (z) => z.occupancy_pct },
    { key: "cap", header: "Capacity", align: "right", hideBelow: "sm", render: (z) => <span className="font-mono">{int(z.capacity)}</span>, sortValue: (z) => z.capacity },
    { key: "free", header: "Available", align: "right", render: (z) => <span className="font-mono">{int(z.available)}</span>, sortValue: (z) => z.available },
    {
      key: "demand", header: "Demand (derived)", hideBelow: "md",
      render: (z) => (z.current_demand_level ?? z.demand_level ? <span className="text-xs">{titleCase((z.current_demand_level ?? z.demand_level) as string)}</span> : <span className="text-muted">{EMPTY}</span>),
    },
  ];

  return (
    <>
      <PageHeader
        title="ParkSense"
        subtitle="Parking-area occupancy measured in SUMO, with derived demand and ranked recommendations."
        meta={
          <>
            <StatusBadge tone={running ? "good" : "neutral"} dot pulse={running}>{running ? "Live" : "Last snapshot"}</StatusBadge>
            <StatusBadge>{zones.length} zones</StatusBadge>
            <StatusBadge tone="warn">No stall-level feed</StatusBadge>
          </>
        }
      />

      <AsyncSection loading={loading && !parking && !cityState} error={error && !cityState ? error : null} onRetry={refresh}>
        <div className="space-y-4">
          {error && cityState && (
            <p role="status" className="rounded-lg border border-warn/30 bg-warn/10 p-3 text-xs text-warn">Parking refresh failed; showing the last successful simulation snapshot.</p>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Overall occupancy" icon={Gauge} tone={isNumber(occupancy) ? (occupancy >= 90 ? "bad" : occupancy >= 70 ? "warn" : "good") : "default"} value={pct(occupancy)} unavailable={!isNumber(occupancy)} hint="Measured" />
            <MetricCard label="Total capacity" icon={CircleParking} value={int(state?.total_capacity)} unavailable={!isNumber(state?.total_capacity)} />
            <MetricCard label="Occupied" icon={Car} value={int(state?.total_occupied)} unavailable={!isNumber(state?.total_occupied)} />
            <MetricCard label="Available" icon={CircleParking} tone={isNumber(state?.total_available) && state.total_available === 0 ? "bad" : "good"} value={int(state?.total_available)} unavailable={!isNumber(state?.total_available)} />
            <MetricCard label="Search time" icon={Search} value={duration(searchTime)} unavailable={!isNumber(searchTime)} hint="From /metrics" />
            <MetricCard label="Recommendations" icon={TrendingUp} value={int(recommendations.length)} hint="From the decision log" />
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Panel className="xl:col-span-7" title="Parking zones on the network" subtitle="Click a zone for details" actions={<ProvenanceBadge kind="measured" />} flush>
              <LiveMap layers={PARKING_LAYERS} selection={selection} onSelect={(s) => setSelectedZoneId(s?.type === "zone" ? s.id : null)} height="clamp(320px, 44vh, 460px)" className="border-t border-line" legend={false} />
            </Panel>

            <Panel className="xl:col-span-5" title="Demand" subtitle="Derived from measured occupancy" actions={<ProvenanceBadge kind="derived" />}>
              <div className="flex flex-col items-center gap-4">
                <GaugeChart value={occupancy} label="Occupied" unit="%" invert />
                <KeyValueList className="w-full">
                  <KeyValue label="Simulation time" mono>{state ? `${num(state.timestamp_s, 0)} s` : EMPTY}</KeyValue>
                  <KeyValue label="Zones reporting" mono>{int(zones.length)}</KeyValue>
                  <KeyValue label="Low / medium / high" mono>{`${demand.Low ?? 0} / ${demand.Medium ?? 0} / ${demand.High ?? 0}`}</KeyValue>
                </KeyValueList>
                <p className="flex w-full items-start gap-2 rounded-lg border border-info/25 bg-info/10 p-2.5 text-[11px] leading-relaxed text-ink">
                  <ProvenanceBadge kind="unavailable" className="shrink-0" />
                  Individual stall occupancy, parking prices and a validated live demand forecast are not reported by this scenario.
                </p>
              </div>
            </Panel>
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <ChartCard className="xl:col-span-5" title="Zone occupancy" subtitle="Share of capacity in use" provenance="measured">
              <OccupancyChart zones={zones} height={260} />
            </ChartCard>

            <Panel className="xl:col-span-7" title="Zone details" subtitle="Click a header to sort, a row to select" flush>
              <DataTable
                columns={columns}
                rows={zones}
                rowKey={(z) => z.zone_id}
                selectedKey={selectedZoneId}
                onRowClick={(z) => setSelectedZoneId(selectedZoneId === z.zone_id ? null : z.zone_id)}
                maxHeight="19rem"
                emptyTitle="No parking zones reported"
                emptyDescription="ParkSense samples zone occupancy during each control cycle after the simulation starts."
              />
            </Panel>
          </div>

          {selectedZone && (
            <Panel title={`${selectedZone.name} · ${selectedZone.zone_id}`} subtitle="Zone-level SUMO parking-area snapshot" actions={<StatusBadge tone={zoneTone(selectedZone.status)}>{titleCase(selectedZone.status)}</StatusBadge>}>
              <div className="mb-2 flex items-center justify-between text-xs text-muted">
                <span>Measured occupancy</span>
                <span className="font-mono text-ink">{int(selectedZone.occupied)} / {int(selectedZone.capacity)} · {pct(selectedZone.occupancy_pct)}</span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-surface-3">
                <div className={`h-full transition-[width] duration-500 ${barTone(selectedZone)}`} style={{ width: `${Math.min(100, Math.max(0, selectedZone.occupancy_pct))}%` }} />
              </div>
              <p className="mt-2 text-[11px] text-muted">{int(selectedZone.available)} available. Individual stall states are not supplied by SUMO.</p>
            </Panel>
          )}

          <Panel title="Recommendations" subtitle="Ranked zones attached to ParkSense decisions" actions={<><ProvenanceBadge kind="recommendation" /><StatusBadge tone="info">{recommendations.length}</StatusBadge></>}>
            {recommendations.length === 0 ? (
              <EmptyState compact title="No recommendations yet" description="A recommendation is listed only when the orchestrator produced one. Nothing is generated in the browser." />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {recommendations.slice(0, 24).map((rec, i) => (
                  <article key={`${rec.decisionId}-${rec.zone_id}-${i}`} className="rounded-xl border border-line bg-surface-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{rec.name || rec.zone_id}</p>
                        <p className="font-mono text-[11px] text-muted">{rec.zone_id}</p>
                      </div>
                      <StatusBadge tone={rec.applied ? "good" : "neutral"}>{rec.applied ? "Applied" : "Logged"}</StatusBadge>
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                      {[["Score", rec.score.toFixed(2)], ["Free", int(rec.available)], ["Occ.", pct(rec.occupancy_pct, 0)]].map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-surface px-1.5 py-1.5">
                          <dt className="text-[10px] uppercase tracking-wide text-muted">{k}</dt>
                          <dd className="font-mono text-xs text-ink">{v}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-2 text-[11px] leading-snug text-muted">{rec.reason || rec.explanation || EMPTY}</p>
                  </article>
                ))}
              </div>
            )}
          </Panel>

          <VoiceAgentSection agent="park_sense" />

          <Panel title="Parking activity" subtitle="Events ParkSense observed, newest first" actions={<StatusBadge tone={running ? "good" : "neutral"} dot>{running ? "Live" : "Last snapshot"}</StatusBadge>}>
            <EventTimeline items={activity} maxHeight="22rem" emptyTitle="No parking activity recorded" emptyDescription="Entries and exits appear after ParkSense sees a change in a SUMO parking area." />
          </Panel>
        </div>
      </AsyncSection>
    </>
  );
}