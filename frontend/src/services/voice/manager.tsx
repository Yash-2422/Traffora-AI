import { PRIORITY_RANK, DEFAULT_SETTINGS, type Announcement, type Candidate, type VoiceAgent, type VoiceInfo, type VoiceLang, type VoicePriority, type VoiceSettings } from "./types";
import { hasMessage, renderMessage } from "./messages";
import { pickVoice, type SpeechEngine } from "./speech";

const STORAGE_KEY = "traffora-voice";
const HISTORY_LIMIT = 150;
const SEEN_LIMIT = 2000;
/** A queued announcement older than this is stale (the situation has moved on) and is dropped instead of spoken. */
const TTL_MS: Record<VoicePriority, number> = { critical: 3 * 60_000, important: 60_000, informational: 20_000 };
/** Upper bound on queued items per level, so a burst can never build an unbounded backlog. */
const QUEUE_CAP: Record<VoicePriority, number> = { critical: 40, important: 12, informational: 4 };

export type EngineStatus = "unsupported" | "idle" | "speaking" | "waiting-for-interaction";

export interface VoiceSnapshot {
  settings: VoiceSettings;
  supported: boolean;
  engineStatus: EngineStatus;
  voices: VoiceInfo[];
  current: Announcement | null;
  queue: Announcement[];
  /** Newest first. Includes announcements that were shown but not spoken (muted / filtered), flagged by `status`. */
  history: Announcement[];
  /** True when the browser blocked speech until the user interacts with the page. */
  needsInteraction: boolean;
  hasHindiVoice: boolean;
}

export interface Clock { now(): number }

function loadSettings(storage: Pick<Storage, "getItem"> | null): VoiceSettings {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return structuredCloneSettings(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
    return {
      ...structuredCloneSettings(DEFAULT_SETTINGS),
      ...parsed,
      voiceURI: { ...DEFAULT_SETTINGS.voiceURI, ...(parsed.voiceURI ?? {}) },
      agents: { ...DEFAULT_SETTINGS.agents, ...(parsed.agents ?? {}) },
      levels: { ...DEFAULT_SETTINGS.levels, ...(parsed.levels ?? {}) },
      rate: clamp(Number(parsed.rate ?? 1), 0.5, 1.6),
      volume: clamp(Number(parsed.volume ?? 1), 0, 1),
      lang: parsed.lang === "hi" ? "hi" : "en",
    };
  } catch {
    return structuredCloneSettings(DEFAULT_SETTINGS);
  }
}

function structuredCloneSettings(s: VoiceSettings): VoiceSettings {
  return { ...s, voiceURI: { ...s.voiceURI }, agents: { ...s.agents }, levels: { ...s.levels } };
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

/**
 * The one voice announcement manager. It owns the settings, the priority queue, de-duplication, history and the single
 * speech engine, and is created once by the application shell (never by a page).
 *
 * Every submitted announcement is recorded and visible in the UI; whether it is also *spoken* depends on the settings,
 * so nothing important is available only as audio.
 */
export class VoiceManager {
  private settings: VoiceSettings;
  private voices: VoiceInfo[] = [];
  private queue: Announcement[] = [];
  private current: Announcement | null = null;
  private history: Announcement[] = [];
  private seen = new Set<string>();
  private nextId = 1;
  private interactionBlocked = false;
  private activated = false;
  private listeners = new Set<() => void>();
  private snapshot: VoiceSnapshot;
  private unsubscribeVoices: (() => void) | null = null;
  private disposed = false;
  /** Increments for every speak() so late callbacks from a cancelled utterance are ignored. */
  private speakToken = 0;

  constructor(
    private engine: SpeechEngine,
    private storage: Pick<Storage, "getItem" | "setItem"> | null,
    private clock: Clock = { now: () => Date.now() }
  ) {
    this.settings = loadSettings(storage);
    this.voices = engine.getVoices();
    this.unsubscribeVoices = engine.onVoicesChanged(() => {
      this.voices = engine.getVoices();
      this.emit();
    });
    this.snapshot = this.buildSnapshot();
  }

  // ------------------------------------------------------------ subscription
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = (): VoiceSnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const l of this.listeners) l();
  }

  private buildSnapshot(): VoiceSnapshot {
    const supported = this.engine.supported;
    const engineStatus: EngineStatus = !supported ? "unsupported" : this.interactionBlocked ? "waiting-for-interaction" : this.current ? "speaking" : "idle";
    return {
      settings: this.settings,
      supported,
      engineStatus,
      voices: this.voices,
      current: this.current,
      queue: [...this.queue],
      history: [...this.history],
      needsInteraction: this.interactionBlocked,
      hasHindiVoice: pickVoice(this.voices, "hi", null) !== null,
    };
  }

  // ---------------------------------------------------------------- settings
  updateSettings(patch: Partial<VoiceSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.persist();
    // Turning voice off (or muting) silences immediately.
    if (!this.canSpeakNow()) this.silence("settings");
    else this.pump();
    this.emit();
  }
  setAgent(agent: VoiceAgent, on: boolean): void {
    this.updateSettings({ agents: { ...this.settings.agents, [agent]: on } });
    if (!on) this.dropQueued((a) => a.agent === agent, `${agent} voice is off`);
  }
  setLevel(level: VoicePriority, on: boolean): void {
    this.updateSettings({ levels: { ...this.settings.levels, [level]: on } });
    if (!on) this.dropQueued((a) => a.priority === level, `${level} announcements are off`);
  }
  setVoice(lang: VoiceLang, voiceURI: string | null): void {
    this.updateSettings({ voiceURI: { ...this.settings.voiceURI, [lang]: voiceURI } });
  }
  mute(): void {
    this.updateSettings({ muted: true });
  }
  resume(): void {
    this.updateSettings({ muted: false, enabled: true });
  }

  private persist(): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* preference simply does not persist */
    }
  }

  // --------------------------------------------------------------- activation
  /** Called on the first user gesture. Browsers may refuse speech before one. */
  markUserActivated(): void {
    this.activated = true;
    if (this.interactionBlocked) {
      this.interactionBlocked = false;
      this.pump();
    }
    this.emit();
  }

  // ------------------------------------------------------------------ submit
  /** Add candidates derived from real backend state. Returns the announcements that were accepted (not duplicates). */
  submit(candidates: Candidate[]): Announcement[] {
    if (this.disposed) return [];
    const accepted: Announcement[] = [];
    for (const c of candidates) {
      if (this.seen.has(c.key) || !hasMessage(c.messageId)) continue;
      this.remember(c.key);
      const a = this.toAnnouncement(c);
      accepted.push(a);
      const reason = this.silentReason(a);
      if (reason) {
        a.status = "text-only";
        a.note = reason;
        this.pushHistory(a);
        continue;
      }
      this.enqueue(a);
    }
    if (accepted.length) {
      this.maybeInterruptForCritical();
      this.pump();
      this.emit();
    }
    return accepted;
  }

  /** The Test Voice button. Bypasses the agent/level filters but not mute or support; still queued like any other line. */
  test(): void {
    this.markUserActivated();
    const c: Candidate = { key: `test:${this.clock.now()}`, agent: "orchestrator", priority: "critical", messageId: "orch.test", params: {}, simTimeS: null, source: "state" };
    const a = this.toAnnouncement(c);
    if (!this.engine.supported) {
      a.status = "text-only";
      a.note = "Speech synthesis is not supported in this browser";
      this.pushHistory(a);
    } else {
      this.silenceForTest();
      this.enqueue(a);
      this.pump(true);
    }
    this.emit();
  }

  private silenceForTest(): void {
    // A test must be audible even if the voice was muted: unmute explicitly rather than silently ignoring the click.
    if (this.settings.muted || !this.settings.enabled) {
      this.settings = { ...this.settings, muted: false, enabled: true };
      this.persist();
    }
  }

  clearHistory(): void {
    this.history = [];
    this.emit();
  }

  /** Stop speaking right now and discard everything queued. */
  cancelAll(): void {
    this.silence("cancelled");
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribeVoices?.();
    this.engine.cancel();
    this.listeners.clear();
  }

  // ------------------------------------------------------------------ internals
  private remember(key: string): void {
    this.seen.add(key);
    if (this.seen.size > SEEN_LIMIT) {
      const first = this.seen.values().next().value as string | undefined;
      if (first !== undefined) this.seen.delete(first);
    }
  }

  private toAnnouncement(c: Candidate): Announcement {
    const wanted = this.settings.lang;
    // Hindi is only spoken if a Hindi voice exists; otherwise the English text is used (and shown), never Hindi text in an English voice.
    const lang: VoiceLang = wanted === "hi" && !pickVoice(this.voices, "hi", this.settings.voiceURI.hi) ? "en" : wanted;
    const a: Announcement = {
      id: this.nextId++, key: c.key, agent: c.agent, priority: c.priority, messageId: c.messageId,
      text: renderMessage(c.messageId, c.params, lang), lang, requestedLang: wanted,
      simTimeS: c.simTimeS, source: c.source, refId: c.refId, createdAtMs: this.clock.now(), status: "queued",
    };
    if (wanted === "hi" && lang === "en") a.note = "No Hindi voice is installed, so this was announced in English";
    return a;
  }

  private canSpeakNow(): boolean {
    return this.engine.supported && this.settings.enabled && !this.settings.muted;
  }

  private silentReason(a: Announcement): string | null {
    if (!this.engine.supported) return "Speech synthesis is not supported in this browser";
    if (!this.settings.enabled) return "Voice announcements are off";
    if (this.settings.muted) return "Muted";
    if (!this.settings.agents[a.agent]) return `${a.agent.replace("_", " ")} voice is off`;
    if (!this.settings.levels[a.priority]) return `${a.priority} announcements are off`;
    return null;
  }

  private pushHistory(a: Announcement): void {
    this.history = [a, ...this.history.filter((h) => h.id !== a.id)].slice(0, HISTORY_LIMIT);
  }

  private enqueue(a: Announcement): void {
    const sameLevel = this.queue.filter((q) => q.priority === a.priority);
    if (sameLevel.length >= QUEUE_CAP[a.priority]) {
      const oldest = sameLevel[0];
      this.queue = this.queue.filter((q) => q.id !== oldest.id);
      this.expire(oldest, "Dropped: too many announcements waiting");
    }
    this.queue.push(a);
    // Stable by priority; FIFO within a priority so an emergency sequence is spoken in the order it happened.
    this.queue.sort((x, y) => PRIORITY_RANK[x.priority] - PRIORITY_RANK[y.priority] || x.id - y.id);
    this.pushHistory(a);
  }

  private expire(a: Announcement, note: string): void {
    a.status = "expired";
    a.note = note;
    this.pushHistory(a);
  }

  /** A critical line never waits behind a lower-priority line that is mid-sentence; it never interrupts another critical one. */
  private maybeInterruptForCritical(): void {
    if (!this.current || this.current.priority === "critical") return;
    if (!this.queue.some((q) => q.priority === "critical")) return;
    const interrupted = this.current;
    this.speakToken++;
    this.engine.cancel();
    interrupted.status = "interrupted";
    interrupted.note = "Interrupted by a critical announcement";
    interrupted.endedAtMs = this.clock.now();
    this.pushHistory(interrupted);
    this.current = null;
  }

  private dropQueued(match: (a: Announcement) => boolean, note: string): void {
    const dropped = this.queue.filter(match);
    if (dropped.length === 0 && !(this.current && match(this.current))) return;
    this.queue = this.queue.filter((q) => !match(q));
    for (const a of dropped) {
      a.status = "text-only";
      a.note = note;
      this.pushHistory(a);
    }
    if (this.current && match(this.current)) {
      this.speakToken++;
      this.engine.cancel();
      this.current.status = "interrupted";
      this.current.note = note;
      this.pushHistory(this.current);
      this.current = null;
      this.pump();
    }
    this.emit();
  }

  private silence(note: string): void {
    this.speakToken++;
    this.engine.cancel();
    if (this.current) {
      this.current.status = "interrupted";
      this.current.note = note === "settings" ? "Stopped" : "Cancelled";
      this.current.endedAtMs = this.clock.now();
      this.pushHistory(this.current);
      this.current = null;
    }
    for (const a of this.queue) {
      a.status = "text-only";
      a.note = this.settings.muted ? "Muted" : this.settings.enabled ? "Cancelled" : "Voice announcements are off";
      this.pushHistory(a);
    }
    this.queue = [];
  }

  private pump(force = false): void {
    if (this.disposed || this.current || this.interactionBlocked) return;
    if (!force && !this.canSpeakNow()) return;
    const now = this.clock.now();
    while (this.queue.length) {
      const next = this.queue.shift() as Announcement;
      if (now - next.createdAtMs > TTL_MS[next.priority]) {
        this.expire(next, "Expired before it could be spoken");
        continue;
      }
      this.start(next);
      return;
    }
  }

  private start(a: Announcement): void {
    const token = ++this.speakToken;
    this.current = a;
    a.status = "speaking";
    a.startedAtMs = this.clock.now();
    const voice = pickVoice(this.voices, a.lang, this.settings.voiceURI[a.lang]);
    this.engine.speak(
      a.text,
      { voiceURI: voice?.voiceURI ?? null, lang: a.lang === "hi" ? "hi-IN" : "en-US", rate: this.settings.rate, volume: this.settings.volume },
      {
        onStart: () => {
          if (token !== this.speakToken) return;
          this.emit();
        },
        onEnd: () => {
          if (token !== this.speakToken || this.current !== a) return;
          a.status = "spoken";
          a.endedAtMs = this.clock.now();
          this.current = null;
          this.pushHistory(a);
          this.pump();
          this.emit();
        },
        onError: (code) => {
          if (token !== this.speakToken || this.current !== a) return;
          this.current = null;
          if (code === "interrupted" || code === "canceled") {
            a.status = "interrupted";
          } else if (code === "not-allowed" && !this.activated) {
            // The browser wants a user gesture first. Put the line back and wait for one.
            a.status = "queued";
            this.queue.unshift(a);
            this.interactionBlocked = true;
          } else {
            a.status = "failed";
            a.note = `Speech error: ${code}`;
          }
          a.endedAtMs = this.clock.now();
          this.pushHistory(a);
          this.pump();
          this.emit();
        },
      }
    );
    this.emit();
  }
}

export type { VoiceAgent };