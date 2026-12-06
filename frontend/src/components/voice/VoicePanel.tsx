import { Link } from "react-router-dom";
import { Trash2, Volume2, VolumeX } from "lucide-react";
import { useVoice } from "../../context/VoiceContext";
import { PRIORITY_LABEL, VOICE_AGENT_LABEL } from "../../services/voice/types";
import { Panel } from "../Panel";
import { EmptyState } from "../AsyncState";
import { StatusBadge } from "../ui/StatusBadge";
import { AnnouncementRow, PRIORITY_TONE } from "./AnnouncementRow";

/** Overview panel: who is speaking now, what is next, and what was said. Everything shown came from a backend record. */
export function VoicePanel({ historyLimit = 8 }: { historyLimit?: number }) {
  const { manager, settings, supported, engineStatus, current, queue, history, needsInteraction } = useVoice();
  const silent = !settings.enabled || settings.muted || !supported;
  const next = queue[0] ?? null;
  const recent = history.filter((h) => h.id !== current?.id).slice(0, historyLimit);

  return (
    <Panel
      title="AI Voice Communications"
      subtitle="Agent announcements, spoken and written"
      actions={
        <>
          <StatusBadge tone={!supported ? "warn" : silent ? "neutral" : engineStatus === "speaking" ? "accent" : "good"} dot pulse={engineStatus === "speaking"}>
            {!supported ? "Unsupported" : silent ? "Muted" : engineStatus === "speaking" ? "Speaking" : engineStatus === "waiting-for-interaction" ? "Waiting for click" : "Listening"}
          </StatusBadge>
          {supported && (
            <button type="button" className="btn-ghost h-8 px-2.5 text-xs" onClick={() => (silent ? manager.resume() : manager.mute())} aria-pressed={silent}>
              {silent ? <Volume2 className="h-3.5 w-3.5" aria-hidden /> : <VolumeX className="h-3.5 w-3.5" aria-hidden />}
              {silent ? "Resume" : "Mute"}
            </button>
          )}
        </>
      }
    >
      {needsInteraction && (
        <p role="status" className="mb-3 rounded-lg border border-info/30 bg-info/10 p-2.5 text-xs text-ink">Click anywhere on the page to allow sound. Announcements are listed below meanwhile.</p>
      )}

      <div className={`rounded-xl border p-3 ${current ? "border-brand/40 bg-brand/10" : "border-line bg-surface-2"}`} aria-live="polite">
        {current ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-ink">{VOICE_AGENT_LABEL[current.agent]}</span>
              <StatusBadge tone={PRIORITY_TONE[current.priority]}>{PRIORITY_LABEL[current.priority]}</StatusBadge>
              <StatusBadge tone="accent" dot pulse>Speaking</StatusBadge>
            </div>
            <p lang={current.lang} className="mt-2 text-sm font-medium leading-snug text-ink">“{current.text}”</p>
          </>
        ) : (
          <p className="text-xs text-muted">{silent ? "Voice is off. Announcements still appear below." : "Nothing is being spoken. Announcements appear here when an agent reports something."}</p>
        )}
      </div>

      {next && (
        <p className="mt-3 text-xs text-muted">
          <span className="font-medium text-ink">Next: </span>
          {VOICE_AGENT_LABEL[next.agent]} — {next.text}
          {queue.length > 1 && <span className="ml-1 font-mono">(+{queue.length - 1} more)</span>}
        </p>
      )}

      <div className="mt-4 flex items-center justify-between">
        <h3 className="eyebrow">Recent announcements</h3>
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <button type="button" className="btn-quiet h-7 px-2 text-xs" onClick={() => manager.clearHistory()}>
              <Trash2 className="h-3 w-3" aria-hidden /> Clear
            </button>
          )}
          <Link to="/voice" className="text-xs font-medium text-brand hover:underline">View all</Link>
        </div>
      </div>
      {recent.length === 0 ? (
        <EmptyState compact title="No announcements yet" description="They appear only when the backend reports a matching event or state change." />
      ) : (
        <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto pr-1">{recent.map((a) => <AnnouncementRow key={a.id} a={a} />)}</ul>
      )}
    </Panel>
  );
}