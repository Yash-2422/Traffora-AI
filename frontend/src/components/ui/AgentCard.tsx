import { Activity, CircleParking, Network, Siren, type LucideIcon } from "lucide-react";
import type { AgentStatus } from "../../lib/types";
import { AGENT_DESCRIPTIONS, AGENT_LABELS, AGENT_RESPONSIBILITIES } from "../../lib/config";
import { EMPTY, agentLabel, clock, isNumber, titleCase } from "../../lib/format";
import { StatusBadge, healthTone } from "./StatusBadge";

const ICONS: Record<string, LucideIcon> = {
  traffic_mind: Activity,
  green_corridor: Siren,
  park_sense: CircleParking,
};

/** One agent: name, backend-reported health, responsibilities, latest activity and the metrics the backend gives. */
export function AgentCard({
  agent,
  compact = false,
  activity,
}: {
  agent: AgentStatus;
  compact?: boolean;
  /** Optional, real, e.g. "3 events in the last 60 s". Omitted when not known. */
  activity?: string;
}) {
  const Icon = ICONS[agent.agent] ?? Network;
  const tone = healthTone(agent.health);
  const ready = String(agent.health).toUpperCase() === "READY";
  const responsibilities = AGENT_RESPONSIBILITIES[agent.agent] ?? [];

  return (
    <article className="panel relative min-w-0 overflow-hidden p-4 transition-shadow hover:shadow-pop">
      <span
        className={`absolute inset-y-0 left-0 w-[3px] ${tone === "good" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "bad" ? "bg-bad" : "bg-line-strong"}`}
        aria-hidden
      />
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand">
          <Icon className="h-[18px] w-[18px]" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="truncate text-sm font-semibold text-ink">{AGENT_LABELS[agent.agent] ?? agentLabel(agent.agent)}</h3>
            <StatusBadge tone={tone} dot pulse={ready}>
              {titleCase(agent.health)}
            </StatusBadge>
          </div>
          <p className="mt-0.5 text-xs text-muted">{AGENT_DESCRIPTIONS[agent.agent] ?? "Agent registered with the orchestrator"}</p>
        </div>
      </div>

      {!compact && responsibilities.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {responsibilities.map((item) => (
            <li key={item} className="rounded-md bg-surface-3 px-2 py-0.5 text-[11px] text-muted">
              {item}
            </li>
          ))}
        </ul>
      )}

      <dl className={`mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 ${compact ? "text-[11px]" : "text-xs"}`}>
        <div className="min-w-0">
          <dt className="text-muted">Available</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">{agent.available ? "yes" : "no"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Latency</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">{isNumber(agent.latency_ms) ? `${agent.latency_ms.toFixed(1)} ms` : EMPTY}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted">Last update</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">{clock(agent.last_update_s)}</dd>
        </div>
      </dl>

      {(agent.message || activity) && (
        <p className="mt-3 line-clamp-2 text-[11px] leading-relaxed text-muted" title={agent.message}>
          <span className="font-medium text-ink">Latest: </span>
          {activity ?? agent.message}
        </p>
      )}
    </article>
  );
}