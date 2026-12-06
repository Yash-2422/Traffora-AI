import { useMemo } from "react";
import { Activity, AlertOctagon, CheckCircle2, GitBranch, Layers, ShieldCheck, Timer } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { buildActivity } from "../lib/activity";
import { AGENT_LABELS } from "../lib/config";
import { EMPTY, agentLabel, clock, dateTime, int, isNumber, num, priorityLabel, titleCase } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { AsyncSection, EmptyState } from "../components/AsyncState";
import { ArchitectureDiagram } from "../components/ArchitectureDiagram";
import { MetricCard } from "../components/ui/MetricCard";
import { AgentCard } from "../components/ui/AgentCard";
import { DataTable, type Column } from "../components/ui/DataTable";
import { EventTimeline } from "../components/ui/EventTimeline";
import { StatusBadge, eventStatusTone } from "../components/ui/StatusBadge";
import type { OrchestratorDecision, OrchestratorEvent } from "../lib/types";
import { VoiceAgentSection } from "../components/voice/VoiceAgentSection";

/** An agent counts as "active" in the diagram if it published an event within this many simulated seconds. */
const ACTIVE_WINDOW_S = 10;

export function Orchestrator() {
  const { agents, status, decisions, events, metrics, cityState, loading, error, refresh } = useAppData();

  // /agents and /status.agents describe the same registry; prefer the dedicated endpoint.
  const agentList = agents.length > 0 ? agents : status?.agents ?? [];
  const availableAgents = agentList.filter((a) => a.available).length;
  const running = Boolean(status?.running && cityState?.simulation_running);
  const now = status?.simulation_time_s ?? cityState?.timestamp_s ?? 0;

  // Diagram motion is derived from real events only, and only while the simulation is running.
  const activeAgents = useMemo(() => {
    const set = new Set<string>();
    if (!running) return set;
    for (const e of events) if (now - e.timestamp_s <= ACTIVE_WINDOW_S && now >= e.timestamp_s) set.add(e.source_agent);
    return set;
  }, [events, now, running]);
  const downstreamActive = useMemo(
    () => running && decisions.some((d) => now >= d.timestamp_s && now - d.timestamp_s <= ACTIVE_WINDOW_S && d.signal_actions.some((a) => a.status === "APPLIED")),
    [decisions, now, running]
  );

  const rejected = decisions.filter((d) => !d.applied || d.validation?.status === "REJECTED");
  const failedEvents = events.filter((e) => e.status === "FAILED" || e.status === "REJECTED");
  const timeline = useMemo(() => buildActivity(events, decisions, 40), [events, decisions]);
  const safety = metrics?.safety;

  const agentActivity = (id: string) => {
    const mine = events.filter((e) => e.source_agent === id);
    if (mine.length === 0) return undefined;
    const last = Math.max(...mine.map((e) => e.timestamp_s));
    return `${mine.length} events · last at t = ${clock(last)}`;
  };

  const decisionColumns: Column<OrchestratorDecision>[] = [
    { key: "t", header: "Sim time", render: (d) => <span className="font-mono text-xs">{clock(d.timestamp_s)}</span>, sortValue: (d) => d.timestamp_s },
    { key: "type", header: "Type", render: (d) => <StatusBadge>{titleCase(d.decision_type)}</StatusBadge>, sortValue: (d) => d.decision_type },
    { key: "src", header: "Source", hideBelow: "sm", render: (d) => <span className="text-xs">{agentLabel(d.source_agent)}</span> },
    { key: "prio", header: "Priority", hideBelow: "md", render: (d) => <span className="font-mono text-xs">{priorityLabel(d.priority)}</span> },
    { key: "validation", header: "Validation", render: (d) => (d.validation ? <StatusBadge tone={d.validation.valid ? "good" : "bad"}>{titleCase(d.validation.status)}</StatusBadge> : <span className="text-muted">{EMPTY}</span>) },
    { key: "applied", header: "Outcome", render: (d) => <StatusBadge tone={d.applied ? "good" : "bad"}>{d.applied ? "Applied" : "Not applied"}</StatusBadge> },
    { key: "why", header: "Explanation", hideBelow: "lg", className: "max-w-sm", render: (d) => <span className="line-clamp-2 text-xs text-muted">{d.explanation || EMPTY}</span> },
  ];

  const eventColumns: Column<OrchestratorEvent>[] = [
    { key: "t", header: "Sim time", render: (e) => <span className="font-mono text-xs">{clock(e.timestamp_s)}</span>, sortValue: (e) => e.timestamp_s },
    { key: "type", header: "Type", render: (e) => <span className="text-xs">{e.event_type}</span>, sortValue: (e) => e.event_type },
    { key: "src", header: "Source", render: (e) => <span className="text-xs">{agentLabel(e.source_agent)}</span> },
    { key: "prio", header: "Priority", hideBelow: "md", render: (e) => <span className="text-xs">{priorityLabel(e.priority)}</span> },
    { key: "status", header: "Status", render: (e) => <StatusBadge tone={eventStatusTone(e.status)}>{titleCase(e.status)}</StatusBadge> },
    { key: "created", header: "Created", hideBelow: "lg", render: (e) => <span className="font-mono text-[11px] text-muted">{dateTime(e.created_at)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Central Orchestrator"
        subtitle="Agent registry, event flow, decisions and safety validation in one place."
        meta={
          <>
            <StatusBadge tone={running ? "good" : "neutral"} dot pulse={running}>{running ? "Simulation running" : "Simulation stopped"}</StatusBadge>
            <StatusBadge tone={agentList.length && availableAgents === agentList.length ? "good" : "warn"}>{availableAgents}/{agentList.length} agents available</StatusBadge>
            {status?.mode && <StatusBadge>{String(status.mode)}</StatusBadge>}
          </>
        }
      />

      <AsyncSection loading={loading && !status} error={error && !status ? error : null} onRetry={refresh}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <MetricCard label="Agents available" icon={Layers} tone={agentList.length && availableAgents === agentList.length ? "good" : "warn"} value={`${availableAgents}/${agentList.length}`} hint="From /agents" />
            <MetricCard label="Decisions logged" icon={GitBranch} value={int(status?.decisions ?? decisions.length)} />
            <MetricCard label="Pending events" icon={Activity} tone={(status?.pending_events ?? 0) > 0 ? "warn" : "good"} value={int(status?.pending_events)} hint="Queue depth" />
            <MetricCard label="Accepted decisions" icon={CheckCircle2} tone="good" value={int(metrics?.accepted_decisions)} />
            <MetricCard label="Rejected decisions" icon={AlertOctagon} tone={(metrics?.rejected_decisions ?? 0) > 0 ? "bad" : "good"} value={int(metrics?.rejected_decisions)} />
            <MetricCard label="Processing latency" icon={Timer} value={isNumber(metrics?.orchestrator_processing_latency_ms) ? num(metrics?.orchestrator_processing_latency_ms, 1) : EMPTY} unit="ms" unavailable={!isNumber(metrics?.orchestrator_processing_latency_ms)} />
          </div>

          <div className="grid gap-4 xl:grid-cols-12">
            <Panel
              className="xl:col-span-7"
              title="System architecture"
              subtitle="Agents publish events to the orchestrator; validated actions reach SUMO"
              actions={<StatusBadge tone={activeAgents.size || downstreamActive ? "accent" : "neutral"}>{activeAgents.size || downstreamActive ? "Flow in last 10 s" : "Idle"}</StatusBadge>}
            >
              <ArchitectureDiagram agents={agentList} activeAgents={activeAgents} downstreamActive={downstreamActive} />
              <p className="mt-4 text-center text-[11px] text-muted">
                A moving marker means that agent published an event (or an action was applied to SUMO) within the last {ACTIVE_WINDOW_S} simulated seconds. A stopped simulation shows no motion.
              </p>
            </Panel>

            <div className="space-y-4 xl:col-span-5">
              <Panel title="Safety validator" subtitle="Every signal action is checked before it reaches SUMO">
                <p className="flex items-start gap-2 rounded-lg border border-brand/25 bg-brand/10 p-3 text-sm font-medium text-ink">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
                  Emergency priority never bypasses traffic safety validation.
                </p>
                {safety ? (
                  <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    {[
                      ["Validated (ACCEPT)", safety.validated_actions, ""],
                      ["Rejected", safety.rejected_actions, ""],
                      ["Applied to simulation", safety.applied_actions, ""],
                      ["Applied without VALID approval", safety.applied_without_valid_validation, safety.applied_without_valid_validation === 0 ? "text-ok" : "text-bad"],
                    ].map(([label, value, tone]) => (
                      <div key={label as string} className="rounded-lg border border-line bg-surface-2 p-2.5">
                        <dt className="text-muted">{label}</dt>
                        <dd className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${tone || "text-ink"}`}>{int(value as number)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-3 text-xs text-muted">Counters appear once the orchestrator has validated an action.</p>
                )}
              </Panel>

              <Panel title="Rejected by validation" actions={<StatusBadge tone={rejected.length ? "bad" : "good"}>{rejected.length}</StatusBadge>}>
                {rejected.length === 0 ? (
                  <EmptyState compact icon={ShieldCheck} title="No rejected decisions" description="Every decision in the current window passed validation." />
                ) : (
                  <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
                    {rejected.slice(0, 30).map((d) => (
                      <li key={d.decision_id} className="rounded-lg border border-bad/25 bg-bad/5 p-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone="bad">{d.validation?.status ? titleCase(d.validation.status) : "Rejected"}</StatusBadge>
                          <StatusBadge>{titleCase(d.decision_type)}</StatusBadge>
                          <span className="ml-auto font-mono text-[11px] text-muted">t = {clock(d.timestamp_s)}</span>
                        </div>
                        {d.validation?.reasons.length ? (
                          <ul className="mt-1.5 space-y-0.5">{d.validation.reasons.map((r, i) => <li key={i} className="text-[11px] leading-snug text-bad">· {r}</li>)}</ul>
                        ) : (
                          <p className="mt-1 text-[11px] text-bad">{d.rejected_reason || "No reason recorded."}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>

          <VoiceAgentSection agent="orchestrator" />

          <Panel title="Agent registry" subtitle="Health and latency reported by each agent">
            {agentList.length === 0 ? (
              <EmptyState compact title="No agents registered" description="The registry is populated when the orchestrator is built, on the first API call." />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {agentList.map((agent) => <AgentCard key={agent.agent} agent={agent} activity={agentActivity(agent.agent)} />)}
              </div>
            )}
          </Panel>

          <div className="grid gap-4 xl:grid-cols-12">
            <Panel className="xl:col-span-7" title="Decision log" subtitle="Newest first" actions={<StatusBadge tone="info">{decisions.length}</StatusBadge>} flush>
              <DataTable columns={decisionColumns} rows={decisions.slice(0, 60)} rowKey={(d) => d.decision_id} maxHeight="26rem" emptyTitle="No decisions yet" emptyDescription="Decisions are produced by the control cycle. Start the simulation to generate them." />
            </Panel>
            <Panel className="xl:col-span-5" title="Event stream" subtitle="Events and decisions, newest first">
              <EventTimeline items={timeline} maxHeight="26rem" emptyTitle="No events recorded" emptyDescription="Agents publish events to the orchestrator once the simulation is running." />
            </Panel>
          </div>

          <Panel
            title="Event history"
            subtitle={`${AGENT_LABELS.traffic_mind}, ${AGENT_LABELS.green_corridor} and ${AGENT_LABELS.park_sense} events as stored by the backend`}
            actions={<><StatusBadge tone="info">{events.length}</StatusBadge>{failedEvents.length > 0 && <StatusBadge tone="bad">{failedEvents.length} failed</StatusBadge>}</>}
            flush
          >
            <DataTable columns={eventColumns} rows={events} rowKey={(e) => e.event_id} maxHeight="26rem" emptyTitle="No events recorded" />
          </Panel>
        </div>
      </AsyncSection>
    </>
  );
}