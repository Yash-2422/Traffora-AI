import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { useVoice } from "../context/VoiceContext";
import { VOICE_AGENTS, VOICE_AGENT_LABEL, type VoiceAgent } from "../services/voice/types";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { EmptyState } from "../components/AsyncState";
import { StatusBadge } from "../components/ui/StatusBadge";
import { VoiceSettings } from "../components/voice/VoiceSettings";
import { VoicePanel } from "../components/voice/VoicePanel";
import { AnnouncementRow } from "../components/voice/AnnouncementRow";

export function VoiceControlCenter() {
  const { manager, history, queue, supported, settings } = useVoice();
  const [filter, setFilter] = useState<VoiceAgent | "all">("all");
  const rows = useMemo(() => (filter === "all" ? history : history.filter((h) => h.agent === filter)), [history, filter]);
  const silent = !settings.enabled || settings.muted;

  return (
    <>
      <PageHeader
        controls={false}
        title="Voice Control Center"
        subtitle="Spoken announcements from TrafficMind, GreenCorridor, ParkSense and the Central Orchestrator, driven only by real backend events."
        meta={
          <>
            <StatusBadge tone={!supported ? "warn" : silent ? "neutral" : "good"} dot>{!supported ? "Speech unsupported" : silent ? "Muted" : "Voice on"}</StatusBadge>
            <StatusBadge>{queue.length} queued</StatusBadge>
            <StatusBadge>{history.length} recorded</StatusBadge>
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7"><VoiceSettings /></div>
        <div className="space-y-4 xl:col-span-5">
          <VoicePanel historyLimit={4} />
        </div>
      </div>

      <Panel
        className="mt-4"
        title="All announcements"
        subtitle="Newest first. Lines that were filtered or muted are listed too, so nothing important is audio-only."
        actions={
          <>
            <label className="sr-only" htmlFor="voice-filter">Filter by agent</label>
            <select id="voice-filter" className="field h-8 w-auto py-1 text-xs" value={filter} onChange={(e) => setFilter(e.target.value as VoiceAgent | "all")}>
              <option value="all">All agents</option>
              {VOICE_AGENTS.map((a) => <option key={a} value={a}>{VOICE_AGENT_LABEL[a]}</option>)}
            </select>
            <button type="button" className="btn-quiet h-8 px-2.5 text-xs" onClick={() => manager.clearHistory()} disabled={history.length === 0}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden /> Clear
            </button>
          </>
        }
      >
        {rows.length === 0 ? (
          <EmptyState title="No announcements" description="Start the simulation. Announcements appear when the backend reports an emergency, a congestion change, a parking change or a decision." />
        ) : (
          <ul className="grid max-h-[32rem] gap-2 overflow-y-auto pr-1 lg:grid-cols-2">{rows.map((a) => <AnnouncementRow key={a.id} a={a} />)}</ul>
        )}
      </Panel>
    </>
  );
}