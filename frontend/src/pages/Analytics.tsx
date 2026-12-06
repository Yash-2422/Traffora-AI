import { useMemo } from "react";
import { BarChart3, Car, Clock, Gauge, Route, Timer } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { useMetricHistory } from "../hooks/useMetricHistory";
import { EMPTY, agentLabel, clock, duration, int, isNumber, num, pct, titleCase } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { AsyncSection, EmptyState } from "../components/AsyncState";
import { MetricCard } from "../components/ui/MetricCard";
import { ChartCard } from "../components/ui/ChartCard";
import { KeyValue, KeyValueList } from "../components/ui/KeyValue";
import { StatusBadge } from "../components/ui/StatusBadge";
import { TrendChart } from "../components/charts/TrendChart";
import { DonutChart } from "../components/charts/DonutChart";
import { BarsChart } from "../components/charts/BarsChart";
import { OccupancyChart } from "../components/charts/OccupancyChart";

export function Analytics() {
  const { metrics, traffic, parking, cityState, status, agents, decisions, emergency, loading, error, refresh, pollIntervalMs } = useAppData();
  const history = useMetricHistory();
  const running = Boolean(status?.running && cityState?.simulation_running);

  const waiting = metrics?.average_waiting_time_s ?? traffic?.average_waiting_time_s ?? null;
  const queue = metrics?.average_queue_length_m ?? traffic?.average_queue_length ?? null;
  const travel = metrics?.average_travel_time_s ?? traffic?.average_travel_time_s ?? null;
  const occupancy = metrics?.parking_occupancy_pct ?? parking?.occupancy_pct ?? null;
  const emergencyTravel = metrics?.emergency_vehicle_travel_time_s ?? null;
  const emergencyResponse = metrics?.emergency_priority_response_time_s ?? null;
  const departed = metrics?.vehicles_departed ?? traffic?.vehicles_departed ?? null;
  const arrived = metrics?.vehicles_arrived ?? traffic?.vehicles_arrived ?? null;
  const completion = isNumber(departed) && isNumber(arrived) && departed > 0 ? (arrived / departed) * 100 : null;
  const accepted = metrics?.accepted_decisions;
  const rejectedCount = metrics?.rejected_decisions;
  const acceptance = isNumber(accepted) && isNumber(rejectedCount) && accepted + rejectedCount > 0 ? (accepted / (accepted + rejectedCount)) * 100 : null;

  const agentList = agents.length ? agents : status?.agents ?? [];
  const parkingZones = parking?.parking?.zones ?? cityState?.parking?.zones ?? [];
  const emergencyVehicles = emergency.vehicles.length ? emergency.vehicles : cityState?.emergency_vehicles ?? [];

  // Real counts of the vehicles TraCI currently reports, by SUMO type.
  const distribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of running ? cityState?.vehicles ?? [] : []) {
      const key = v.is_emergency ? "Emergency" : titleCase(v.vehicle_class ?? v.vehicle_type ?? "Unclassified");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].map(([name, value]) => ({ name, value, color: name === "Emergency" ? "rgb(var(--bad))" : undefined }));
  }, [running, cityState?.vehicles]);

  const decisionTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of decisions) counts.set(titleCase(d.decision_type), (counts.get(titleCase(d.decision_type)) ?? 0) + 1);
    return [...counts.entries()].map(([name, value]) => ({ name, value }));
  }, [decisions]);

  const latency = agentList.filter((a) => isNumber(a.latency_ms)).map((a) => ({ name: agentLabel(a.agent), value: Number((a.latency_ms as number).toFixed(1)) }));

  return (
    <>
      <PageHeader
        title="Analytics"
        subtitle="Measured performance of the network, the agents and the decision pipeline."
        meta={
          <>
            <StatusBadge tone={running ? "good" : "neutral"} dot pulse={running}>{running ? "Collecting" : "Simulation stopped"}</StatusBadge>
            <StatusBadge>{history.length} samples this session</StatusBadge>
          </>
        }
      />

      <AsyncSection loading={loading && !metrics} error={error && !metrics ? error : null} onRetry={refresh}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Avg waiting time" icon={Clock} value={num(waiting)} unit="s" unavailable={!isNumber(waiting)} trend={history.map((h) => h.waiting)} />
            <MetricCard label="Avg queue length" icon={Route} value={num(queue)} unit="m" unavailable={!isNumber(queue)} trend={history.map((h) => h.queue)} />
            <MetricCard label="Avg travel time" icon={Timer} value={duration(travel)} unavailable={!isNumber(travel)} />
            <MetricCard label="Emergency response" icon={Timer} tone="warn" value={duration(emergencyResponse)} unavailable={!isNumber(emergencyResponse)} hint="Request to green" />
            <MetricCard label="Emergency travel" icon={Timer} value={duration(emergencyTravel)} unavailable={!isNumber(emergencyTravel)} />
            <MetricCard label="Parking occupancy" icon={Gauge} tone={isNumber(occupancy) ? (occupancy >= 90 ? "bad" : occupancy >= 70 ? "warn" : "good") : "default"} value={pct(occupancy)} unavailable={!isNumber(occupancy)} trend={history.map((h) => h.occupancy)} />
          </div>

          <h2 className="eyebrow pt-2">Traffic</h2>
          <div className="grid gap-4 xl:grid-cols-2">
            <ChartCard title="Waiting time" subtitle="Average per sample" provenance="measured">
              <TrendChart data={history} height={220} series={[{ key: "waiting", label: "Avg waiting", unit: " s" }]} />
            </ChartCard>
            <ChartCard title="Queue length" subtitle="Average per sample" provenance="measured">
              <TrendChart data={history} height={220} series={[{ key: "queue", label: "Avg queue", color: "warn", unit: " m" }]} />
            </ChartCard>
            <ChartCard title="Average speed" subtitle="km/h across all vehicles" provenance="measured">
              <TrendChart data={history} height={220} series={[{ key: "speed", label: "Speed", color: "ok", unit: " km/h" }]} />
            </ChartCard>
            <ChartCard title="Congested junctions" subtitle="Junctions at MEDIUM or HIGH" provenance="measured">
              <TrendChart data={history} height={220} series={[{ key: "congested", label: "Congested", color: "bad" }]} />
            </ChartCard>
            <ChartCard title="Travel time" subtitle="Average per sample" provenance="measured">
              <TrendChart data={history} height={220} series={[{ key: "travel", label: "Avg travel", color: "violet", unit: " s" }]} />
            </ChartCard>
            <ChartCard title="Throughput" subtitle="Vehicles departed and arrived" provenance="measured">
              <TrendChart data={history} height={220} series={[{ key: "departed", label: "Departed" }, { key: "arrived", label: "Arrived", color: "ok" }]} />
            </ChartCard>
          </div>

          <h2 className="eyebrow pt-2">Network and parking</h2>
          <div className="grid gap-4 xl:grid-cols-3">
            <ChartCard title="Vehicle distribution" subtitle="In the network now, by type" provenance="measured">
              <DonutChart data={distribution} centerLabel="vehicles" height={200} emptyTitle="No vehicles in the network" emptyDescription="Shown while the simulation is running." />
            </ChartCard>
            <ChartCard title="Parking occupancy by zone" provenance="measured">
              <OccupancyChart zones={parkingZones} height={200} />
            </ChartCard>
            <ChartCard title="Parking occupancy trend" subtitle="Aggregate per sample" provenance="measured">
              <TrendChart data={history} height={200} series={[{ key: "occupancy", label: "Occupancy", color: "ok", unit: "%" }]} />
            </ChartCard>
          </div>

          <h2 className="eyebrow pt-2">Agents and decisions</h2>
          <div className="grid gap-4 xl:grid-cols-3">
            <ChartCard title="Agent latency" subtitle="Last reported, per agent" provenance="measured" footnote="Latency is reported by the backend for each agent; agents that report none are omitted.">
              <BarsChart data={latency} unit=" ms" height={200} emptyTitle="No latency reported" emptyDescription="Agents report latency once they have processed a step." />
            </ChartCard>
            <ChartCard title="Decisions by type" subtitle={`${decisions.length} in the log`} provenance="measured">
              <DonutChart data={decisionTypes} centerLabel="decisions" height={200} emptyTitle="No decisions yet" />
            </ChartCard>
            <Panel title="Decision quality" subtitle="Validation outcomes">
              <KeyValueList>
                <KeyValue label="Accepted" mono>{int(accepted)}</KeyValue>
                <KeyValue label="Rejected" mono>{int(rejectedCount)}</KeyValue>
                <KeyValue label="Acceptance rate" mono>{pct(acceptance)}</KeyValue>
                <KeyValue label="Deferred" mono>{int(metrics?.deferred_decisions)}</KeyValue>
                <KeyValue label="Processing latency" mono>{isNumber(metrics?.orchestrator_processing_latency_ms) ? `${num(metrics?.orchestrator_processing_latency_ms, 1)} ms` : EMPTY}</KeyValue>
                <KeyValue label="Agent availability" mono>{pct(metrics?.agent_availability_pct)}</KeyValue>
                <KeyValue label="Pending events" mono>{int(status?.pending_events)}</KeyValue>
              </KeyValueList>
            </Panel>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Emergency history" subtitle="Journeys reported by GreenCorridor" actions={<StatusBadge tone="info">{emergencyVehicles.length}</StatusBadge>}>
              {emergencyVehicles.length === 0 ? (
                <EmptyState compact title="No emergency journeys" description="An entry appears only when an emergency vehicle is detected in the simulation." />
              ) : (
                <ul className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {emergencyVehicles.map((v) => (
                    <li key={v.event_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs">
                      <span className="font-mono font-semibold text-ink">{v.vehicle_id}</span>
                      <span className="font-mono text-muted">t = {clock(v.timestamp_s)} · {v.route.length} edges</span>
                      <StatusBadge tone={["ARRIVED", "CLEARED"].includes(v.status.toUpperCase()) ? "good" : "warn"}>{titleCase(v.status)}</StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Simulation totals">
              <KeyValueList>
                <KeyValue label="Simulation time" mono>{clock(metrics?.simulation_time_s ?? status?.simulation_time_s)}</KeyValue>
                <KeyValue label="Steps executed" mono>{int(metrics?.steps)}</KeyValue>
                <KeyValue label="Vehicles departed" mono>{int(departed)}</KeyValue>
                <KeyValue label="Vehicles arrived" mono>{int(arrived)}</KeyValue>
                <KeyValue label="Trip completion" mono>{pct(completion)}</KeyValue>
                <KeyValue label="Vehicles in network" mono>{int(cityState?.traffic?.vehicle_count)}</KeyValue>
                <KeyValue label="Congestion events" mono>{int(traffic?.congestion_events)}</KeyValue>
                <KeyValue label="Parking search time" mono>{duration(metrics?.parking_search_time_s)}</KeyValue>
              </KeyValueList>
            </Panel>
          </div>

          <Panel title="Metric provenance" subtitle="What is measured and what is not">
            {metrics?.notes?.length ? (
              <ul className="mb-3 space-y-1 rounded-lg border border-line bg-surface-2 p-3">
                {metrics.notes.map((note, i) => <li key={i} className="text-[11px] leading-relaxed text-muted">· {note}</li>)}
              </ul>
            ) : null}
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-line bg-surface-2 p-3">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><BarChart3 className="h-3.5 w-3.5 text-brand" aria-hidden />Time series</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  The backend exposes current values only, with no history endpoint. These charts accumulate the {history.length} samples this browser received while polling every {(pollIntervalMs / 1000).toFixed(0)} s. Values are never interpolated or back-filled.
                </p>
              </div>
              <div className="rounded-lg border border-line bg-surface-2 p-3">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Car className="h-3.5 w-3.5 text-brand" aria-hidden />Missing values</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  A metric the orchestrator reports as <code className="font-mono text-ink">null</code> is shown as a dash and left out of the charts, so an unmeasured value is never mistaken for zero.
                </p>
              </div>
            </div>
            {!metrics && <EmptyState compact title="No metrics received" description="Start the simulation so the orchestrator can report metrics." />}
          </Panel>
        </div>
      </AsyncSection>
    </>
  );
}