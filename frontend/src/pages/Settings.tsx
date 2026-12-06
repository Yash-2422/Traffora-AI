import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useAppData } from "../context/AppDataContext";
import { useTheme, type ThemeMode } from "../theme/ThemeProvider";
import { API_BASE_URL, POLL_IDLE_MS, POLL_RUNNING_MS } from "../lib/config";
import { connectionState } from "../lib/connection";
import { EMPTY, clock } from "../lib/format";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { StatusBadge } from "../components/ui/StatusBadge";
import { KeyValue, KeyValueList } from "../components/ui/KeyValue";
import { Link } from "react-router-dom";
import { useVoice } from "../context/VoiceContext";

const MODES: { id: ThemeMode; label: string; hint: string; icon: LucideIcon }[] = [
  { id: "light", label: "Light", hint: "Bright surfaces for well-lit rooms", icon: Sun },
  { id: "dark", label: "Dark", hint: "Low-glare command-center look", icon: Moon },
  { id: "system", label: "System", hint: "Follow your device setting", icon: Monitor },
];

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-line bg-surface-2 p-3">
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      <input type="checkbox" role="switch" className="mt-1 h-4 w-4 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Only settings that actually do something: theme, sidebar, motion; plus a read-only view of the connection. */
export function Settings() {
  const { mode, resolved, setMode, reducedMotion, setReducedMotion, sidebarCollapsed, setSidebarCollapsed } = useTheme();
  const { status, error, lastUpdated, pollIntervalMs } = useAppData();
  const conn = connectionState(error, lastUpdated);
  const config = status?.config ?? {};
  const voice = useVoice();
  const voiceSilent = !voice.settings.enabled || voice.settings.muted;

  return (
    <>
      <PageHeader title="Settings" subtitle="Preferences are stored in this browser only." controls={false} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Appearance" subtitle={`Currently showing the ${resolved} theme`}>
          <div role="radiogroup" aria-label="Theme" className="grid gap-3 sm:grid-cols-3">
            {MODES.map(({ id, label, hint, icon: Icon }) => {
              const on = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setMode(id)}
                  className={`relative rounded-xl border p-3 text-left transition-colors ${on ? "border-brand bg-brand/10" : "border-line bg-surface-2 hover:bg-surface-3"}`}
                >
                  {on && <Check className="absolute right-2 top-2 h-4 w-4 text-brand" aria-hidden />}
                  <Icon className="h-5 w-5 text-brand" aria-hidden />
                  <span className="mt-2 block text-sm font-medium text-ink">{label}</span>
                  <span className="block text-[11px] leading-snug text-muted">{hint}</span>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel title="Interface" subtitle="Layout and motion">
          <div className="space-y-3">
            <Toggle checked={sidebarCollapsed} onChange={setSidebarCollapsed} label="Collapse the sidebar" hint="Icons only on desktop. Remembered between visits." />
            <Toggle checked={reducedMotion} onChange={setReducedMotion} label="Reduce motion" hint="Turns off transitions and animations. Your system's reduced-motion setting is always respected." />
          </div>
        </Panel>

        <Panel
          title="Voice announcements"
          subtitle="Spoken agent updates"
          actions={<StatusBadge tone={!voice.supported ? "warn" : voiceSilent ? "neutral" : "good"} dot>{!voice.supported ? "Unsupported" : voiceSilent ? "Muted" : "On"}</StatusBadge>}
        >
          <Toggle
            checked={voice.settings.enabled}
            onChange={(v) => voice.manager.updateSettings({ enabled: v })}
            label="Enable voice announcements"
            hint="Language, voice, volume, speed, agents and levels are in the Voice Control Center."
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/voice" className="btn-primary">Open Voice Control Center</Link>
            <button type="button" className="btn-ghost" onClick={() => voice.manager.test()} disabled={!voice.supported}>Test voice</button>
          </div>
        </Panel>

        <Panel title="Backend connection" subtitle="Read-only. Set at build time" actions={<StatusBadge tone={conn.tone} dot>{conn.label}</StatusBadge>}>
          <KeyValueList>
            <KeyValue label="API base URL" mono>{API_BASE_URL}</KeyValue>
            <KeyValue label="Last successful poll">{lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : EMPTY}</KeyValue>
            <KeyValue label="Polling interval" mono>{pollIntervalMs / 1000} s</KeyValue>
            <KeyValue label="Idle / running" mono>{POLL_IDLE_MS / 1000} s / {POLL_RUNNING_MS / 1000} s</KeyValue>
          </KeyValueList>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">{conn.detail}. To point the dashboard at another backend, rebuild with VITE_API_BASE_URL.</p>
        </Panel>

        <Panel title="Simulation" subtitle="Configuration reported by the backend">
          {Object.keys(config).length === 0 ? (
            <p className="text-xs text-muted">No configuration reported yet. Start the simulation to see it.</p>
          ) : (
            <KeyValueList>
              <KeyValue label="Simulation time" mono>{clock(status?.simulation_time_s)}</KeyValue>
              {Object.entries(config).filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v)).map(([k, v]) => (
                <KeyValue key={k} label={k.replace(/_/g, " ")} mono>{v === null ? EMPTY : String(v)}</KeyValue>
              ))}
            </KeyValueList>
          )}
          <p className="mt-3 text-[11px] text-muted">Start, step and stop are in the header of each page.</p>
        </Panel>
      </div>
    </>
  );
}