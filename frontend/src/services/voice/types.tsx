export type VoiceAgent = "traffic_mind" | "green_corridor" | "park_sense" | "orchestrator";
export type VoicePriority = "critical" | "important" | "informational";
export type VoiceLang = "en" | "hi";

export const VOICE_AGENTS: VoiceAgent[] = ["traffic_mind", "green_corridor", "park_sense", "orchestrator"];
export const VOICE_AGENT_LABEL: Record<VoiceAgent, string> = {
  traffic_mind: "TrafficMind",
  green_corridor: "GreenCorridor",
  park_sense: "ParkSense",
  orchestrator: "Central Orchestrator",
};
export const PRIORITY_RANK: Record<VoicePriority, number> = { critical: 0, important: 1, informational: 2 };
export const PRIORITY_LABEL: Record<VoicePriority, string> = { critical: "Critical", important: "Important", informational: "Informational" };

export type MessageParams = Record<string, string | number | null | undefined>;

/** What the director derives from real backend state. It has no text yet; text is rendered when it is queued. */
export interface Candidate {
  /** Stable identity, e.g. `event:<event_id>:gc.detected`. The same key is never announced twice. */
  key: string;
  agent: VoiceAgent;
  priority: VoicePriority;
  messageId: string;
  params: MessageParams;
  /** Simulation time of the underlying backend event/state, if it has one. */
  simTimeS: number | null;
  /** Which kind of backend record this came from (shown in the panel as provenance). */
  source: "event" | "decision" | "state";
  /** Backend id (event_id / action_id) when there is one. */
  refId?: string;
}

export type AnnouncementStatus = "queued" | "speaking" | "spoken" | "text-only" | "interrupted" | "expired" | "failed";

export interface Announcement {
  id: number;
  key: string;
  agent: VoiceAgent;
  priority: VoicePriority;
  messageId: string;
  /** The text shown AND spoken. */
  text: string;
  /** Language the text is written in (may differ from the requested language when no voice exists for it). */
  lang: VoiceLang;
  requestedLang: VoiceLang;
  simTimeS: number | null;
  source: Candidate["source"];
  refId?: string;
  createdAtMs: number;
  startedAtMs?: number;
  endedAtMs?: number;
  status: AnnouncementStatus;
  /** Why it was not spoken (muted, agent off, level off, unsupported, ...). */
  note?: string;
}

export interface VoiceSettings {
  enabled: boolean;
  muted: boolean;
  lang: VoiceLang;
  /** Chosen voice per language (voiceURI). null = automatic. */
  voiceURI: Record<VoiceLang, string | null>;
  rate: number;
  volume: number;
  agents: Record<VoiceAgent, boolean>;
  levels: Record<VoicePriority, boolean>;
}

export const DEFAULT_SETTINGS: VoiceSettings = {
  enabled: true,
  muted: false,
  lang: "en",
  voiceURI: { en: null, hi: null },
  rate: 1,
  volume: 1,
  agents: { traffic_mind: true, green_corridor: true, park_sense: true, orchestrator: true },
  levels: { critical: true, important: true, informational: false },
};

export interface VoiceInfo {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}