import { Volume2, VolumeX } from "lucide-react";
import { useVoice } from "../../context/VoiceContext";
import { VOICE_AGENT_LABEL, type VoiceAgent } from "../../services/voice/types";
import { Panel } from "../Panel";
import { EmptyState } from "../AsyncState";
import { StatusBadge } from "../ui/StatusBadge";
import { AnnouncementRow } from "./AnnouncementRow";

const TITLE: Record<VoiceAgent, string> = {
  traffic_mind: "TrafficMind voice",
  green_corridor: "Emergency voice announcements",
  park_sense: "ParkSense voice",
  orchestrator: "Multi-agent voice communication",
};

/**
 * Voice activity for one agent. It reads the same shared manager as every other panel; it never starts its own engine.
 * The Orchestrator variant shows every agent and the pending queue.
 */
export function VoiceAgentSection({ agent }: { agent: VoiceAgent }) {
  const { manager, settings, supported, current, queue, history } = useVoice();
  const all = agent === "orchestrator";
  const mine = all ? history : history.filter((h) => h.agent === agent);
  const spoken = mine.find((h) => h.status === "spoken");
  const speakingNow = current && (all || current.agent === agent) ? current : null;
  const on = settings.agents[agent];
  const silent = !settings.enabled || settings.muted || !supported;
  const pending = all ? queue : queue.filter((q) => q.agent === agent);

  return (
    <Panel
      title={TITLE[agent]}
      subtitle={all ? "Everything the agents have said, newest first" : `${VOICE_AGENT_LABEL[agent]} announcements`}
      actions={
        <>
          <StatusBadge tone={!supported ? "warn" : silent || !on ? "neutral" : speakingNow ? "accent" : "good"} dot pulse={Boolean(speakingNow)}>
            {!supported ? "Unsupported" : silent ? "Muted" : !on ? "Agent voice off" : speakingNow ? "Speaking" : "On"}
          </StatusBadge>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
            {on ? <Volume2 className="h-3.5 w-3.5" aria-hidden /> : <VolumeX className="h-3.5 w-3.5" aria-hidden />}
            <span className="sr-only">Voice for {VOICE_AGENT_LABEL[agent]}</span>
            <input type="checkbox" role="switch" checked={on} onChange={(e) => manager.setAgent(agent, e.target.checked)} />
          </label>
        </>
      }
    >
      {speakingNow && (
        <p lang={speakingNow.lang} className="mb-3 rounded-lg border border-brand/40 bg-brand/10 p-2.5 text-sm text-ink" aria-live="polite">
          <span className="mr-1 text-xs font-semibold">{all ? `${VOICE_AGENT_LABEL[speakingNow.agent]}:` : "Speaking:"}</span>“{speakingNow.text}”
        </p>
      )}
      {!speakingNow && spoken && <p className="mb-3 text-xs text-muted"><span className="font-medium text-ink">Last spoken: </span>{spoken.text}</p>}
      {pending.length > 0 && (
        <p className="mb-3 text-xs text-muted"><span className="font-medium text-ink">Pending: </span>{pending.length} announcement{pending.length === 1 ? "" : "s"} waiting{all ? "" : " for this agent"}.</p>
      )}
      {all && pending.length > 0 && (
        <ol className="mb-3 space-y-1">
          {pending.slice(0, 6).map((q) => (
            <li key={q.id} className="truncate rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs text-muted">{VOICE_AGENT_LABEL[q.agent]} — {q.text}</li>
          ))}
        </ol>
      )}
      {mine.length === 0 ? (
        <EmptyState compact title="Nothing announced yet" description="This agent speaks only when the backend reports something in its area." />
      ) : (
        <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">{mine.slice(0, 12).map((a) => <AnnouncementRow key={a.id} a={a} />)}</ul>
      )}
    </Panel>
  );
}