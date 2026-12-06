import type { VoiceInfo, VoiceLang } from "./types";

export interface SpeakOptions {
  voiceURI: string | null;
  /** BCP-47 tag used when no specific voice is chosen. */
  lang: string;
  rate: number;
  volume: number;
}

export interface SpeakCallbacks {
  onStart: () => void;
  onEnd: () => void;
  /** `code` is the SpeechSynthesisErrorEvent.error value, e.g. "not-allowed", "interrupted", "synthesis-failed". */
  onError: (code: string) => void;
}

/** The only thing the manager needs from a speech backend. The browser implementation is below; tests inject a fake. */
export interface SpeechEngine {
  readonly supported: boolean;
  getVoices(): VoiceInfo[];
  onVoicesChanged(listener: () => void): () => void;
  speak(text: string, options: SpeakOptions, callbacks: SpeakCallbacks): void;
  cancel(): void;
}

/** window.speechSynthesis. No external service, no AI voice model: these are the voices installed on the device/browser. */
export class BrowserSpeechEngine implements SpeechEngine {
  readonly supported: boolean;
  private keepAlive: unknown = null;
  // A strong reference prevents Chrome from garbage-collecting the utterance (and silently dropping its events).
  private current: SpeechSynthesisUtterance | null = null;

  constructor() {
    this.supported = typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  }

  getVoices(): VoiceInfo[] {
    if (!this.supported) return [];
    return window.speechSynthesis.getVoices().map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang, localService: v.localService, default: v.default }));
  }

  onVoicesChanged(listener: () => void): () => void {
    if (!this.supported) return () => undefined;
    const synth = window.speechSynthesis;
    synth.addEventListener("voiceschanged", listener);
    // Some browsers fill the list lazily without firing the event; poll briefly.
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (synth.getVoices().length > 0 || tries > 10) {
        window.clearInterval(timer);
        listener();
      }
    }, 400);
    return () => {
      synth.removeEventListener("voiceschanged", listener);
      window.clearInterval(timer);
    };
  }

  speak(text: string, options: SpeakOptions, callbacks: SpeakCallbacks): void {
    if (!this.supported) {
      callbacks.onError("unsupported");
      return;
    }
    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = options.voiceURI ? synth.getVoices().find((v) => v.voiceURI === options.voiceURI) : undefined;
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = options.lang;
    }
    utterance.rate = options.rate;
    utterance.volume = options.volume;
    utterance.onstart = () => callbacks.onStart();
    utterance.onend = () => {
      this.stopKeepAlive();
      if (this.current === utterance) this.current = null;
      callbacks.onEnd();
    };
    utterance.onerror = (event) => {
      this.stopKeepAlive();
      if (this.current === utterance) this.current = null;
      callbacks.onError(event.error ?? "unknown");
    };
    this.current = utterance;
    try {
      synth.speak(utterance);
      // Chrome pauses long utterances after ~15 s; nudging the queue keeps them going. Our lines are short, so this rarely fires.
      this.keepAlive = window.setInterval(() => {
        if (synth.speaking && !synth.paused) {
          synth.pause();
          synth.resume();
        }
      }, 10000);
    } catch {
      this.current = null;
      callbacks.onError("synthesis-failed");
    }
  }

  cancel(): void {
    if (!this.supported) return;
    this.stopKeepAlive();
    window.speechSynthesis.cancel();
  }

  private stopKeepAlive(): void {
    if (this.keepAlive !== null) window.clearInterval(this.keepAlive as number);
    this.keepAlive = null;
  }
}

const TAG: Record<VoiceLang, string> = { en: "en", hi: "hi" };

/** Voices whose language tag starts with the language (e.g. "en-US", "en-IN", "hi-IN"). */
export function voicesForLang(voices: VoiceInfo[], lang: VoiceLang): VoiceInfo[] {
  const prefix = TAG[lang];
  return voices.filter((v) => v.lang.toLowerCase().replace("_", "-").split("-")[0] === prefix);
}

/** The chosen voice if it still exists for this language, else the default/first available, else null. */
export function pickVoice(voices: VoiceInfo[], lang: VoiceLang, chosen: string | null): VoiceInfo | null {
  const candidates = voicesForLang(voices, lang);
  if (chosen) {
    const found = candidates.find((v) => v.voiceURI === chosen);
    if (found) return found;
  }
  return candidates.find((v) => v.default) ?? candidates[0] ?? null;
}