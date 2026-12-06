import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTheme, type ThemeMode } from "../theme/ThemeProvider";

const OPTIONS: { mode: ThemeMode; label: string; icon: LucideIcon }[] = [
  { mode: "light", label: "Light", icon: Sun },
  { mode: "dark", label: "Dark", icon: Moon },
  { mode: "system", label: "System", icon: Monitor },
];

/**
 * Theme selector. `segmented` shows all three modes at once (sidebar, settings); `menu` is the compact
 * button with a dropdown used in the top bar.
 */
export function ThemeToggle({ variant = "segmented", iconOnly = false }: { variant?: "segmented" | "menu"; iconOnly?: boolean }) {
  const { mode, resolved, setMode } = useTheme();

  if (variant === "segmented") {
    return (
      <div role="radiogroup" aria-label="Colour theme" className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-surface-2 p-1">
        {OPTIONS.map(({ mode: m, label, icon: Icon }) => {
          const active = mode === m;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setMode(m)}
              title={`${label} mode`}
              className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all ${
                active ? "bg-surface text-ink shadow-card ring-1 ring-line" : "text-muted hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {!iconOnly && <span>{label}</span>}
            </button>
          );
        })}
      </div>
    );
  }

  return <ThemeMenu mode={mode} resolved={resolved} setMode={setMode} />;
}

function ThemeMenu({ mode, resolved, setMode }: { mode: ThemeMode; resolved: "light" | "dark"; setMode: (m: ThemeMode) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const Current = resolved === "dark" ? Moon : Sun;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="btn-ghost h-9 gap-2 px-2.5"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Theme: ${mode}. Change theme`}
        title="Change theme"
      >
        <Current className="h-4 w-4" aria-hidden />
        <span className="hidden text-xs capitalize sm:inline">{mode === "system" ? "System" : mode}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-40 rounded-xl border border-line bg-surface p-1 shadow-pop">
          {OPTIONS.map(({ mode: m, label, icon: Icon }) => (
            <button
              key={m}
              type="button"
              role="menuitemradio"
              aria-checked={mode === m}
              onClick={() => {
                setMode(m);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-ink transition-colors hover:bg-surface-3"
            >
              <Icon className="h-4 w-4 text-muted" aria-hidden />
              <span className="flex-1">{label}</span>
              {mode === m && <Check className="h-4 w-4 text-brand" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}