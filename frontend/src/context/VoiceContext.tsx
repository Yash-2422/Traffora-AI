import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useVoiceAnnouncements } from "../hooks/useVoiceAnnouncements";
import { VoiceDirector } from "../services/voice/director";
import { VoiceManager, type VoiceSnapshot } from "../services/voice/manager";
import { BrowserSpeechEngine } from "../services/voice/speech";

const VoiceManagerContext = createContext<VoiceManager | null>(null);

function safeStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Owns the one speech engine, queue and director for the whole app. Mounted once in the shell (inside AppDataProvider),
 * so changing pages never restarts or duplicates voice.
 */
export function VoiceProvider({ children }: { children: ReactNode }) {
  const [manager] = useState(() => new VoiceManager(new BrowserSpeechEngine(), safeStorage()));
  const [director] = useState(() => new VoiceDirector());

  useVoiceAnnouncements(manager, director);

  useEffect(() => {
    // Browsers may refuse speech until the user has interacted with the page.
    const activate = () => manager.markUserActivated();
    window.addEventListener("pointerdown", activate, { once: true });
    window.addEventListener("keydown", activate, { once: true });
    const stop = () => manager.cancelAll();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pointerdown", activate);
      window.removeEventListener("keydown", activate);
      window.removeEventListener("pagehide", stop);
    };
  }, [manager]);

  return <VoiceManagerContext.Provider value={manager}>{children}</VoiceManagerContext.Provider>;
}

export interface VoiceApi extends VoiceSnapshot {
  manager: VoiceManager;
}

/** Live voice state plus the manager's controls. Subscribes to a single shared store: no per-page engines. */
export function useVoice(): VoiceApi {
  const manager = useContext(VoiceManagerContext);
  if (!manager) throw new Error("useVoice must be used inside <VoiceProvider>");
  const snapshot = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
  return { ...snapshot, manager };
}