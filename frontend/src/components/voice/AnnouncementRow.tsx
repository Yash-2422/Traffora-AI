import type { Announcement, AnnouncementStatus, VoicePriority } from "../../services/voice/types";
import { PRIORITY_LABEL, VOICE_AGENT_LABEL } from "../../services/voice/types";
import { clock } from "../../lib/format";
import { StatusBadge, type PillTone } from "../ui/StatusBadge";

export const PRIORITY_TONE: Record<VoicePriority, PillTone> = { critical: "bad", important: "warn", informational: "neutral" };
const STATUS_LABEL: Record<AnnouncementStatus, string> = {
  queued: "Queued", speaking: "Speaking", spoken: "Spoken", "text-only": "Not spoken", interrupted: "Interrupted", expired: "Expired", failed: "Failed",
};
const STATUS_TONE: Record<AnnouncementStatus, PillTone> = {
  queued: "info", speaking: "accent", spoken: "good", "text-only": "neutral", interrupted: "warn", expired: "neutral", failed: "bad",
};

export function wallTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** One announcement: who, how urgent, what it said, and what actually happened to it. The text is always visible. */
export function AnnouncementRow({ a, showStatus = true }: { a: Announcement; showStatus?: boolean }) {
  return (
    <li className="rounded-xl border border-line bg-surface-2 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-semibold text-ink">{VOICE_AGENT_LABEL[a.agent]}</span>
        <StatusBadge tone={PRIORITY_TONE[a.priority]}>{PRIORITY_LABEL[a.priority]}</StatusBadge>
        {showStatus && <StatusBadge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</StatusBadge>}
        <span className="ml-auto font-mono text-[11px] text-muted" title="Simulation time of the backend record · wall-clock time it was announced">
          {a.simTimeS !== null ? `t = ${clock(a.simTimeS)} · ` : ""}
          {wallTime(a.createdAtMs)}
        </span>
      </div>
      <p lang={a.lang} className="mt-1.5 text-sm leading-snug text-ink">{a.text}</p>
      {a.note && <p className="mt-1 text-[11px] text-muted">{a.note}</p>}
    </li>
  );
}