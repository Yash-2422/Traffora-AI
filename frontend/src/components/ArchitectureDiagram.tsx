import { Activity, CircleParking, Cpu, Database, GitMerge, Network, Radio, ShieldCheck, Siren, Workflow, type LucideIcon } from "lucide-react";
import { AGENT_LABELS } from "../lib/config";
import type { AgentStatus } from "../lib/types";
import { healthTone } from "./ui/StatusBadge";

const AGENTS: { id: string; icon: LucideIcon; role: string }[] = [
  { id: "traffic_mind", icon: Activity, role: "Congestion and signal timing" },
  { id: "green_corridor", icon: Siren, role: "Emergency priority" },
  { id: "park_sense", icon: CircleParking, role: "Parking occupancy" },
];

const INTERNALS: { label: string; icon: LucideIcon }[] = [
  { label: "Agent Registry", icon: Network },
  { label: "Shared State", icon: Database },
  { label: "Event Manager", icon: Radio },
  { label: "Decision Engine", icon: GitMerge },
  { label: "Safety Validator", icon: ShieldCheck },
  { label: "Simulation Coordinator", icon: Workflow },
];

interface Props {
  agents: AgentStatus[];
  /** Agent ids that published an event in the last few simulated seconds. Empty when nothing is flowing. */
  activeAgents: Set<string>;
  /** True only while the simulation is running AND a validated action reached SUMO recently. */
  downstreamActive: boolean;
}

function Connector({ active }: { active: boolean }) {
  return (
    <div className="relative mx-auto h-8 w-px bg-line-strong" aria-hidden>
      {active && <span className="absolute -left-[2px] top-0 h-3 w-[5px] animate-travel rounded-full bg-brand" />}
    </div>
  );
}

/**
 * Architecture of the system. The boxes are static; the highlighted connectors animate only when the backend has
 * produced a matching event/action within the last few simulated seconds. Idle diagram = no motion.
 */
export function ArchitectureDiagram({ agents, activeAgents, downstreamActive }: Props) {
  const byId = new Map(agents.map((a) => [a.agent as string, a]));
  return (
    <div className="mx-auto max-w-3xl" role="group" aria-label="System architecture">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {AGENTS.map(({ id, icon: Icon, role }) => {
          const agent = byId.get(id);
          const tone = agent ? healthTone(agent.health) : "neutral";
          return (
            <div key={id} className="flex flex-col">
              <div className="panel flex-1 p-3 text-center">
                <span className="mx-auto grid h-9 w-9 place-items-center rounded-lg bg-brand/10 text-brand"><Icon className="h-[18px] w-[18px]" aria-hidden /></span>
                <p className="mt-2 text-sm font-semibold text-ink">{AGENT_LABELS[id]}</p>
                <p className="text-[11px] text-muted">{role}</p>
                <p className={`mt-1.5 text-[11px] font-medium ${tone === "good" ? "text-ok" : tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "text-faint"}`}>
                  {agent ? agent.health : "Not registered"}
                </p>
              </div>
              <div className="hidden sm:block"><Connector active={activeAgents.has(id)} /></div>
            </div>
          );
        })}
      </div>
      <div className="sm:hidden"><Connector active={activeAgents.size > 0} /></div>

      <div className="rounded-2xl border border-brand/30 bg-brand/[0.04] p-4">
        <div className="mb-3 flex items-center justify-center gap-2 text-sm font-semibold text-ink">
          <Cpu className="h-4 w-4 text-brand" aria-hidden />
          Central Orchestrator
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {INTERNALS.map(({ label, icon: Icon }) => (
            <div key={label} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs text-ink">
              <Icon className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />
              {label}
            </div>
          ))}
        </div>
      </div>

      <Connector active={downstreamActive} />
      <div className="panel mx-auto max-w-xs p-3 text-center">
        <p className="text-sm font-semibold text-ink">SUMO</p>
        <p className="text-[11px] text-muted">Traffic simulation via TraCI</p>
      </div>
    </div>
  );
}