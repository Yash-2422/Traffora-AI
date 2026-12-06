import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const THEME_KEY = "traffora-theme";
const MOTION_KEY = "traffora-motion";
const SIDEBAR_KEY = "traffora-sidebar";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // private mode / blocked storage: fall back to defaults
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* preference simply does not persist */
  }
}

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function resolve(mode: ThemeMode): ResolvedTheme {
  return mode === "system" ? (systemPrefersDark() ? "dark" : "light") : mode;
}

/**
 * Writes the theme to <html> synchronously. It runs BEFORE React re-renders, so anything that reads
 * CSS variables while rendering (charts, the map) always sees the new theme.
 */
function applyToDocument(theme: ResolvedTheme): void {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0B1120" : "#F3F5F9");
}

interface PreferencesValue {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  reducedMotion: boolean;
  setReducedMotion: (value: boolean) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (value: boolean) => void;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const saved = readStorage(THEME_KEY);
    return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
  });
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolve(mode));
  const [reducedMotion, setReducedMotionState] = useState(() => readStorage(MOTION_KEY) === "reduced");
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(() => readStorage(SIDEBAR_KEY) === "collapsed");

  const setMode = useCallback((next: ThemeMode) => {
    const theme = resolve(next);
    applyToDocument(theme); // DOM first, then state
    writeStorage(THEME_KEY, next);
    setModeState(next);
    setResolved(theme);
  }, []);

  // Follow the operating system while the mode is "system".
  useEffect(() => {
    if (mode !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const theme = resolve("system");
      applyToDocument(theme);
      setResolved(theme);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [mode]);

  // Keep several open tabs in step.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY) return;
      const next = event.newValue;
      if (next === "light" || next === "dark" || next === "system") {
        const theme = resolve(next);
        applyToDocument(theme);
        setModeState(next);
        setResolved(theme);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setReducedMotion = useCallback((value: boolean) => {
    const root = document.documentElement;
    if (value) root.setAttribute("data-motion", "reduced");
    else root.removeAttribute("data-motion");
    writeStorage(MOTION_KEY, value ? "reduced" : "full");
    setReducedMotionState(value);
  }, []);

  const setSidebarCollapsed = useCallback((value: boolean) => {
    writeStorage(SIDEBAR_KEY, value ? "collapsed" : "expanded");
    setSidebarCollapsedState(value);
  }, []);

  // Make sure <html> agrees with state after mount (the inline script in index.html already did this before paint).
  useEffect(() => {
    applyToDocument(resolved);
  }, [resolved]);

  const value = useMemo<PreferencesValue>(
    () => ({ mode, resolved, setMode, reducedMotion, setReducedMotion, sidebarCollapsed, setSidebarCollapsed }),
    [mode, resolved, setMode, reducedMotion, setReducedMotion, sidebarCollapsed, setSidebarCollapsed]
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function useTheme(): PreferencesValue {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error("useTheme must be used inside <ThemeProvider>");
  return context;
}