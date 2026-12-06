import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowUpRight, CircleParking, Clock, Gauge, Car, ShieldCheck, Siren, TrafficCone, Users } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { useMetricHistory } from "../hooks/useMetricHistory";
import { activeEmergencyVehicles } from "../lib/derive";
import { buildActivity } from "../lib/activity";
import { EMPTY, int, isNumber, num, pct, titleCase, clock, timeOfDay } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { ErrorState } from "../components/AsyncState";
import { MetricCard, type MetricTone } from "../components/ui/MetricCard";
import { MetricRowSkeleton } from "../components/ui/Skeleton";
import { AgentCard } from "../components/ui/AgentCard";
import { ChartCard } from "../components/ui/ChartCard";
import { EventTimeline } from "../components/ui/EventTimeline";
import { StatusBadge } from "../components/ui/StatusBadge";
import { TrendChart } from "../components/charts/TrendChart";
import { DonutChart } from "../components/charts/DonutChart";
import { BarsChart } from "../components/charts/BarsChart";
import { OccupancyChart } from "../components/charts/OccupancyChart";
import { LiveMap } from "../components/map/LiveMap";
import { DEFAULT_LAYERS } from "../components/map/layers";
import { agentLabel } from "../lib/format";
import { VoicePanel } from "../components/voice/VoicePanel";

const LEVEL_TONE: Record<string, MetricTone> = { LOW: "good", MEDIUM: "warn", HIGH: "bad" };

export function Overview() {
  const { status, cityState, agents, events, decisions, parking, metrics, loading, error, lastUpdated, refresh } = useAppData();
  const history = useMetricHistory();

  const running = Boolean(status?.running);
  const traffic = cityState?.traffic ?? null;
  const parkingState = parking?.parking ?? cityState?.parking ?? null;
  const activeEmergencies = activeEmergencyVehicles(cityState?.emergency_vehicles ?? [], running && Boolean(cityState?.simulation_running));

  const levels = traffic?.junction_levels ?? {};
  const junctionCount = Object.keys(levels).length;
  const congested = traffic?.congested_junctions?.length ?? 0;
  const speedKmh = isNumber(traffic?.average_speed_mps) ? traffic.average_speed_mps * 3.6 : null;

  const agentList = agents.length ? agents : cityState?.agents ?? [];
  const agentsUp = agentList.filter((a) => a.available).length;

  // Vehicle distribution: real counts of the vehicles TraCI currently reports, grouped by SUMO vehicle type.
  const distribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const vehicle of running ? cityState?.vehicles ?? [] : []) {
      const key = vehicle.is_emergency ? "Emergency" : titleCase(vehicle.vehicle_class ?? vehicle.vehicle_type ?? "Unclassified");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].map(([name, value]) => ({ name, value, color: name === "Emergency" ? "rgb(var(--bad))" : undefined }));
  }, [running, cityState?.vehicles]);

  // Agent activity: how many of the loaded events each agent produced.
  const agentActivity = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.source_agent, (counts.get(event.source_agent) ?? 0) + 1);
    return [...counts.entries()].map(([name, value]) => ({ name: agentLabel(name), value }));
  }, [events]);

  const activity = useMemo(() => buildActivity(events, decisions, 9), [events, decisions]);
  const safety = metrics?.safety;
  const first = loading && !cityState && !status;

  return (
    <>
      <PageHeader
        title="Smart City Overview"
        subtitle="Real-time intelligence for urban mobility operations."
        meta={
          <>
            <StatusBadge tone={running ? "good" : "neutral"} dot pulse={running}>
              {running ? "Simulation running" : "Simulation stopped"}
            </StatusBadge>
            <StatusBadge>
              <Clock className="h-3 w-3" aria-hidden />
              t = {clock(status?.simulation_time_s)}
            </StatusBadge>
            <span className="text-[11px] text-muted">
              Last updated {lastUpdated ? timeOfDay(new Date(lastUpdated).toISOString()) : EMPTY}
              {status?.config?.seed != null ? ` · seed ${String(status.config.seed)}` : ""}
            </span>
          </>
        }
      />

      {error && !cityState && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={() => void refresh()} />
        </div>
      )}

      {/* KPIs */}
      {first ? (
        <MetricRowSkeleton />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <MetricCard
            label="Active vehicles"
            icon={Car}
            tone="accent"
            value={int(traffic?.vehicle_count)}
            unavailable={!isNumber(traffic?.vehicle_count)}
            hint={isNumber(metrics?.vehicles_departed) ? `${int(metrics?.vehicles_departed)} departed · ${int(metrics?.vehicles_arrived)} arrived` : "From SUMO via TraCI"}
            trend={history.map((h) => h.vehicles)}
          />
          <MetricCard
            label="Average traffic speed"
            icon={Gauge}
            value={num(speedKmh, 1)}
            unit="km/h"
            unavailable={speedKmh === null}
            hint={isNumber(traffic?.average_speed_mps) ? `${num(traffic.average_speed_mps, 1)} m/s measured` : "No vehicles measured yet"}
            trend={history.map((h) => h.speed)}
          />
          <MetricCard
            label="Congestion level"
            icon={TrafficCone}
            tone={LEVEL_TONE[(traffic?.congestion_level ?? "").toUpperCase()] ?? "default"}
            value={traffic ? titleCase(traffic.congestion_level) : EMPTY}
            unavailable={!traffic}
            hint={junctionCount ? `${congested} of ${junctionCount} junctions congested` : "TrafficMind has not reported junctions"}
            trend={history.map((h) => h.congested)}
          />
          <MetricCard
            label="Active emergency vehicles"
            icon={Siren}
            tone={activeEmergencies.length ? "bad" : "default"}
            value={String(activeEmergencies.length)}
            hint={activeEmergencies.length ? activeEmergencies.map((v) => v.vehicle_id).join(", ") : "None in the network"}
          />
          <MetricCard
            label="Parking availability"
            icon={CircleParking}
            value={parkingState ? int(parkingState.total_available) : EMPTY}
            unit={parkingState ? `/ ${int(parkingState.total_capacity)} spaces` : undefined}
            unavailable={!parkingState}
            hint={parkingState ? `${pct(parkingState.overall_occupancy_pct)} occupied across ${parkingState.zones.length} zones` : "Not reported yet"}
            trend={history.map((h) => h.occupancy)}
          />
          <MetricCard
            label="Active AI agents"
            icon={Users}
            tone={agentList.length === 0 ? "default" : agentsUp === agentList.length ? "good" : "warn"}
            value={agentList.length ? `${agentsUp}/${agentList.length}` : EMPTY}
            unavailable={agentList.length === 0}
            hint={isNumber(metrics?.agent_availability_pct) ? `${num(metrics?.agent_availability_pct, 0)}% availability` : "Registered after the simulation starts"}
          />
        </div>
      )}

      {/* Map + agents */}
      <div className="mt-5 grid gap-4 xl:grid-cols-12">
        <Panel
          className="xl:col-span-8"
          title="Live city map"
          subtitle="SUMO network, live vehicles, signals, congestion, emergency routes and parking zones"
          actions={
            <Link to="/map" className="btn-ghost h-8 px-2.5 text-xs">
              Open City Map
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
          flush
        >
          <LiveMap layers={DEFAULT_LAYERS} height="clamp(360px, 52vh, 560px)" className="border-t border-line" />
        </Panel>

        <div className="space-y-4 xl:col-span-4">
          <Panel title="AI agent status" subtitle="Health as reported by the backend" bodyClassName="space-y-3">
            {agentList.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">No agents registered yet. Start the simulation to initialise them.</p>
            ) : (
              agentList.map((agent) => <AgentCard key={agent.agent} agent={agent} compact />)
            )}
          </Panel>

          <Panel title="Safety validation" subtitle="Every signal action is checked independently">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-ok/10 text-ok">
                <ShieldCheck className="h-[18px] w-[18px]" aria-hidden />
              </span>
              <div className="min-w-0 text-xs leading-relaxed text-muted">
                <p className="font-medium text-ink">Emergency priority never bypasses traffic safety validation.</p>
                {safety ? (
                  <p className="mt-1 font-mono tabular-nums">
                    validated {safety.validated_actions} · rejected {safety.rejected_actions} · applied {safety.applied_actions} · applied without VALID{" "}
                    <span className={safety.applied_without_valid_validation === 0 ? "text-ok" : "font-semibold text-bad"}>{safety.applied_without_valid_validation}</span>
                  </p>
                ) : (
                  <p className="mt-1">Counters appear once the orchestrator has validated an action.</p>
                )}
              </div>
            </div>
          </Panel>
        </div>
      </div>

      {/* Voice communications */}
      <div className="mt-4"><VoicePanel /></div>

      {/* Activity + analytics preview */}
      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        <Panel className="xl:col-span-5" title="Recent activity" subtitle="Backend events and decisions, newest first" actions={<Link to="/orchestrator" className="text-xs font-medium text-brand hover:underline">All events</Link>}>
          <EventTimeline
            items={activity}
            maxHeight="26rem"
            emptyTitle="No activity yet"
            emptyDescription="Events appear here as the agents publish them to the orchestrator."
          />
        </Panel>

        <div className="grid gap-4 sm:grid-cols-2 xl:col-span-7">
          <ChartCard title="Traffic trend" subtitle="Average waiting time and queue length" provenance="measured" footnote="Samples collected by this browser while it was open.">
            <TrendChart
              height={190}
              compact
              data={history}
              series={[
                { key: "waiting", label: "Waiting", unit: " s" },
                { key: "queue", label: "Queue", unit: " m" },
              ]}
            />
          </ChartCard>
          <ChartCard title="Vehicle distribution" subtitle="Vehicles in the network now, by type" provenance="measured">
            <DonutChart data={distribution} centerLabel="vehicles" height={150} emptyTitle="No vehicles in the network" emptyDescription="Shown while the simulation is running." />
          </ChartCard>
          <ChartCard title="Parking occupancy" subtitle="Per zone" provenance="measured">
            <OccupancyChart zones={parkingState?.zones ?? []} height={190} />
          </ChartCard>
          <ChartCard title="Agent activity" subtitle="Events published per agent" provenance="measured" footnote={`${events.length} events loaded.`}>
            <BarsChart data={agentActivity} height={190} emptyTitle="No agent events yet" emptyDescription="Counts come from /events." />
          </ChartCard>
        </div>
      </div>

      <p className="mt-5 flex items-center gap-1.5 text-[11px] text-muted">
        <Activity className="h-3 w-3" aria-hidden />
        Values marked Measured come from the SUMO simulation. Where the backend reports nothing, a dash is shown instead of a number.
      </p>
    </>
  );
}