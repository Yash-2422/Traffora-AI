import { useMemo } from "react";
import { Activity, Clock, Gauge, Route, TrafficCone, Truck } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { useMetricHistory } from "../hooks/useMetricHistory";
import { buildActivity, validationSummary } from "../lib/activity";
import { EMPTY, clock, int, isNumber, num, titleCase } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { AsyncSection, EmptyState } from "../components/AsyncState";
import { MetricCard, type MetricTone } from "../components/ui/MetricCard";
import { ChartCard } from "../components/ui/ChartCard";
import { DataTable, type Column } from "../components/ui/DataTable";
import { EventTimeline } from "../components/ui/EventTimeline";
import { KeyValue, KeyValueList } from "../components/ui/KeyValue";
import { ProvenanceBadge, StatusBadge, levelTone } from "../components/ui/StatusBadge";
import { TrendChart } from "../components/charts/TrendChart";
import { BarsChart } from "../components/charts/BarsChart";
import type { JunctionTraffic, SignalAction } from "../lib/types";
import { VoiceAgentSection } from "../components/voice/VoiceAgentSection";

const LEVEL_TONE: Record<string, MetricTone> = { LOW: "good", MEDIUM: "warn", HIGH: "bad" };
const LEVEL_RANK: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

interface JunctionRow {
  id: string;
  level: string;
  detail?: JunctionTraffic;
  signal?: { kind: string; phase: number; remaining: number; locked: boolean };
}

export function TrafficMind() {
  const { traffic, cityState, decisions, events, status, loading, error, refresh, metrics } = useAppData();
  const history = useMetricHistory();
  const running = Boolean(status?.running);

  const state = traffic?.traffic ?? cityState?.traffic ?? null;
  const levels = state?.junction_levels ?? {};
  const details = useMemo(() => new Map((state?.junctions ?? []).map((j) => [j.junction_id, j])), [state?.junctions]);
  const signals = cityState?.signals ?? {};

  const rows: JunctionRow[] = useMemo(
    () =>
      Object.entries(levels).map(([id, level]) => {
        const s = signals[id];
        return { id, level, detail: details.get(id), signal: s ? { kind: s.phase_kind, phase: s.phase_index, remaining: s.remaining_s, locked: s.emergency_locked } : undefined };
      }),
    [levels, details, signals]
  );

  const trafficDecisions = decisions.filter((d) => d.decision_type === "TRAFFIC_OPTIMIZATION" || d.source_agent === "traffic_mind");
  const trafficActions: { decisionTime: number; action: SignalAction }[] = trafficDecisions.flatMap((d) =>
    d.signal_actions.filter((a) => a.source_agent === "traffic_mind").map((action) => ({ decisionTime: d.timestamp_s, action }))
  );
  const trafficEvents = useMemo(() => buildActivity(events.filter((e) => e.source_agent === "traffic_mind"), [], 12), [events]);

  const levelCounts = useMemo(() => {
    const c: Record<string, number> = { LOW: 0, MEDIUM: 0, HIGH: 0 };
    for (const level of Object.values(levels)) c[level.toUpperCase()] = (c[level.toUpperCase()] ?? 0) + 1;
    return c;
  }, [levels]);

  const waiting = traffic?.average_waiting_time_s ?? state?.average_waiting_time_s;
  const queue = traffic?.average_queue_length ?? state?.average_queue_length_m;
  const predicted = rows.filter((r) => r.detail?.predicted_level);
  const attention = rows.filter((r) => r.detail?.requires_attention);

  const columns: Column<JunctionRow>[] = [
    { key: "id", header: "Junction", render: (r) => <span className="font-mono">{r.id}</span>, sortValue: (r) => r.id },
    { key: "level", header: "Measured level", render: (r) => <StatusBadge tone={levelTone(r.level)}>{titleCase(r.level)}</StatusBadge>, sortValue: (r) => LEVEL_RANK[r.level.toUpperCase()] ?? -1 },
    { key: "veh", header: "Vehicles", align: "right", render: (r) => <span className="font-mono">{isNumber(r.detail?.vehicle_count) ? int(r.detail?.vehicle_count) : EMPTY}</span>, sortValue: (r) => r.detail?.vehicle_count ?? null },
    { key: "queue", header: "Queue", align: "right", hideBelow: "sm", render: (r) => <span className="font-mono">{r.detail ? `${int(r.detail.queue_vehicles)} · ${num(r.detail.queue_length_m, 0)} m` : EMPTY}</span>, sortValue: (r) => r.detail?.queue_length_m ?? null },
    { key: "wait", header: "Waiting", align: "right", hideBelow: "md", render: (r) => <span className="font-mono">{r.detail ? `${num(r.detail.mean_waiting_time_s, 1)} s` : EMPTY}</span>, sortValue: (r) => r.detail?.mean_waiting_time_s ?? null },
    {
      key: "pred", header: "Model prediction", hideBelow: "md",
      render: (r) => (r.detail?.predicted_level ? <StatusBadge tone={levelTone(r.detail.predicted_level)}>{titleCase(r.detail.predicted_level)}</StatusBadge> : <span className="text-muted">{EMPTY}</span>),
    },
    {
      key: "signal", header: "Signal", hideBelow: "lg",
      render: (r) => (r.signal ? <span className="text-xs">{titleCase(r.signal.kind)} · {num(r.signal.remaining, 0)} s{r.signal.locked ? " · locked" : ""}</span> : <span className="text-muted">{EMPTY}</span>),
    },
    { key: "attn", header: "Attention", align: "right", render: (r) => (r.detail?.requires_attention ? <StatusBadge tone="warn">Needs attention</StatusBadge> : <span className="text-muted">{r.detail ? "No" : EMPTY}</span>) },
  ];

  return (
    <>
      <PageHeader
        title="TrafficMind"
        subtitle="Congestion detection, short-term prediction and signal recommendations for the junction grid."
        meta={
          <>
            <StatusBadge tone={running ? "good" : "neutral"} dot pulse={running}>{running ? "Simulation running" : "Simulation stopped"}</StatusBadge>
            <StatusBadge>t = {clock(traffic?.simulation_time_s ?? state?.timestamp_s)}</StatusBadge>
            {state?.forecast_method && <StatusBadge tone="info">Forecast: {state.forecast_method}</StatusBadge>}
          </>
        }
      />

      <AsyncSection loading={loading && !traffic} error={error && !traffic ? error : null} onRetry={refresh}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Congestion level" icon={TrafficCone} tone={LEVEL_TONE[(state?.congestion_level ?? "").toUpperCase()] ?? "default"} value={state ? titleCase(state.congestion_level) : EMPTY} unavailable={!state} hint="Overall, measured" />
            <MetricCard label="Vehicles" icon={Truck} value={int(state?.vehicle_count)} unavailable={!isNumber(state?.vehicle_count)} trend={history.map((h) => h.vehicles)} />
            <MetricCard label="Mean speed" icon={Gauge} value={num(state?.average_speed_mps)} unit="m/s" unavailable={!isNumber(state?.average_speed_mps)} trend={history.map((h) => h.speed)} />
            <MetricCard label="Avg waiting" icon={Clock} value={num(waiting)} unit="s" unavailable={!isNumber(waiting)} trend={history.map((h) => h.waiting)} />
            <MetricCard label="Avg queue" icon={Route} value={num(queue)} unit="m" unavailable={!isNumber(queue)} trend={history.map((h) => h.queue)} />
            <MetricCard label="Congested junctions" icon={Activity} tone={state && state.congested_junctions.length ? "warn" : "default"} value={state ? int(state.congested_junctions.length) : EMPTY} unavailable={!state} hint="MEDIUM or HIGH" />
          </div>

          {/* Measured / predicted / recommended, kept visibly apart */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Measured now" subtitle="Read from SUMO through TraCI" actions={<ProvenanceBadge kind="measured" />}>
              {Object.keys(levels).length === 0 ? (
                <EmptyState compact title="No junction data" description="TrafficMind publishes levels during each control cycle." />
              ) : (
                <BarsChart
                  height={150}
                  data={[
                    { name: "Low", value: levelCounts.LOW },
                    { name: "Medium", value: levelCounts.MEDIUM },
                    { name: "High", value: levelCounts.HIGH },
                  ]}
                />
              )}
              <p className="mt-2 text-[11px] text-muted">Junctions per measured congestion level.</p>
            </Panel>

            <Panel title="Predicted" subtitle="Model output, not an observation" actions={<ProvenanceBadge kind="predicted" />}>
              {predicted.length === 0 ? (
                <EmptyState compact title="No prediction reported" description="Predicted levels appear on junctions once the forecaster has enough history." />
              ) : (
                <ul className="max-h-44 space-y-1 overflow-y-auto pr-1">
                  {predicted.map((r) => (
                    <li key={r.id} className="flex items-center justify-between rounded-lg border border-line bg-surface-2 px-2.5 py-1.5">
                      <span className="font-mono text-xs">{r.id}</span>
                      <span className="flex items-center gap-1.5 text-[11px] text-muted">
                        {titleCase(r.level)} <span aria-hidden>→</span>
                        <StatusBadge tone={levelTone(r.detail?.predicted_level)}>{titleCase(r.detail?.predicted_level ?? "")}</StatusBadge>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {state?.forecast_horizon_s != null && <p className="mt-2 text-[11px] text-muted">Horizon {num(state.forecast_horizon_s, 0)} s · method {state.forecast_method ?? EMPTY}.</p>}
            </Panel>

            <Panel title="Recommended" subtitle="Signal actions proposed by TrafficMind" actions={<ProvenanceBadge kind="recommendation" />}>
              {attention.length === 0 && trafficActions.length === 0 ? (
                <EmptyState compact title="No recommendation" description="The decision engine acts only on HIGH congestion or an explicit green-extension request." />
              ) : (
                <div className="space-y-2">
                  {attention.length > 0 && (
                    <p className="text-xs text-muted">Needs attention: <span className="font-mono text-ink">{attention.map((r) => r.id).join(", ")}</span></p>
                  )}
                  <ul className="max-h-36 space-y-1 overflow-y-auto pr-1">
                    {trafficActions.slice(0, 8).map(({ action }) => (
                      <li key={action.action_id} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] text-muted">
                        <span className="text-ink">{action.tls_id}</span> · {titleCase(action.action_type)} · {action.duration_s != null ? `${num(action.duration_s, 0)} s` : action.green_plan && Object.keys(action.green_plan).length ? "green plan" : EMPTY}
                        {action.validation && <> · {titleCase(action.validation.outcome)}</>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="mt-2 text-[11px] text-muted">A recommendation only takes effect after safety validation.</p>
            </Panel>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <ChartCard className="xl:col-span-2" title="Traffic trend" subtitle="Waiting time, queue length and vehicles" provenance="measured" footnote={`Built from the ${history.length} samples this browser received. Nothing is interpolated.`}>
              <TrendChart
                data={history}
                height={250}
                series={[
                  { key: "waiting", label: "Avg waiting", unit: " s" },
                  { key: "queue", label: "Avg queue", unit: " m" },
                  { key: "vehicles", label: "Vehicles" },
                ]}
              />
            </ChartCard>

            <Panel title="Traffic metrics">
              <KeyValueList>
                <KeyValue label="Simulation time" mono>{clock(traffic?.simulation_time_s)}</KeyValue>
                <KeyValue label="Vehicles departed" mono>{int(traffic?.vehicles_departed)}</KeyValue>
                <KeyValue label="Vehicles arrived" mono>{int(traffic?.vehicles_arrived)}</KeyValue>
                <KeyValue label="Avg travel time" mono>{isNumber(traffic?.average_travel_time_s) ? `${num(traffic?.average_travel_time_s)} s` : EMPTY}</KeyValue>
                <KeyValue label="Halting vehicles" mono>{isNumber(state?.halting_vehicles) ? int(state?.halting_vehicles) : EMPTY}</KeyValue>
                <KeyValue label="Congestion events" mono>{int(traffic?.congestion_events)}</KeyValue>
                <KeyValue label="Signal decisions" mono>{int(trafficDecisions.length)}</KeyValue>
                <KeyValue label="Accepted / rejected" mono>{int(metrics?.accepted_decisions)} / {int(metrics?.rejected_decisions)}</KeyValue>
              </KeyValueList>
            </Panel>
          </div>

          <Panel title="Junction intelligence" subtitle="One row per junction. Click a header to sort." flush>
            <DataTable
              columns={columns}
              rows={rows}
              rowKey={(r) => r.id}
              maxHeight="26rem"
              emptyTitle="No junctions reported"
              emptyDescription="Start the simulation so TrafficMind can publish junction levels."
            />
          </Panel>

          <VoiceAgentSection agent="traffic_mind" />

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Signal decision history" subtitle="Decisions originated by TrafficMind" actions={<StatusBadge tone="info">{trafficDecisions.length}</StatusBadge>}>
              {trafficDecisions.length === 0 ? (
                <EmptyState compact title="No traffic decisions yet" description="Decisions appear when congestion reaches HIGH or a green extension is requested." />
              ) : (
                <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
                  {trafficDecisions.slice(0, 30).map((d) => {
                    const v = validationSummary(d);
                    return (
                      <li key={d.decision_id} className="rounded-xl border border-line bg-surface-2 p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={d.applied ? "good" : "neutral"}>{d.applied ? "Applied" : "Not applied"}</StatusBadge>
                          {d.validation && <StatusBadge tone={d.validation.valid ? "good" : "bad"}>{titleCase(d.validation.status)}</StatusBadge>}
                          {v.accepted + v.rejected + v.deferred > 0 && <span className="font-mono text-[11px] text-muted">{v.accepted} ok · {v.rejected} rej{v.deferred ? ` · ${v.deferred} def` : ""}</span>}
                          <span className="ml-auto font-mono text-[11px] text-muted">t = {clock(d.timestamp_s)}</span>
                        </div>
                        <p className="mt-1.5 text-xs leading-snug text-ink">{d.explanation || "No explanation recorded."}</p>
                        {d.rejected_reason && <p className="mt-1 text-[11px] text-bad">{d.rejected_reason}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="TrafficMind events" subtitle="Newest first">
              <EventTimeline items={trafficEvents} maxHeight="24rem" emptyTitle="No TrafficMind events" emptyDescription="Congestion events appear here as TrafficMind publishes them." />
            </Panel>
          </div>
        </div>
      </AsyncSection>
    </>
  );
}