import { Volume2, VolumeX } from "lucide-react";
import { useVoice } from "../../context/VoiceContext";
import { pickVoice, voicesForLang } from "../../services/voice/speech";
import { VOICE_AGENTS, VOICE_AGENT_LABEL, PRIORITY_LABEL, type VoiceLang, type VoicePriority } from "../../services/voice/types";
import { Panel } from "../Panel";
import { StatusBadge } from "../ui/StatusBadge";

const LEVEL_HELP: Record<VoicePriority, string> = {
  critical: "Emergency detection and priority, blocked safety validation, connection loss",
  important: "Congestion changes, parking full or in demand, recommendations, agent problems",
  informational: "Simulation start/stop, routine parking changes, agents registering",
};

function Switch({ checked, onChange, label, hint, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-4 rounded-xl border border-line bg-surface-2 p-3 ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="mt-1 h-4 w-4 shrink-0" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Every voice control. Used by the Voice Control Center page; Settings links to it. */
export function VoiceSettings() {
  const { manager, settings, supported, voices, hasHindiVoice, needsInteraction } = useVoice();
  const silent = !settings.enabled || settings.muted;
  const langVoices = voicesForLang(voices, settings.lang);
  const effective = pickVoice(voices, settings.lang, settings.voiceURI[settings.lang]);

  return (
    <div className="space-y-4">
      {!supported && (
        <p role="alert" className="rounded-lg border border-warn/30 bg-warn/10 p-3 text-xs text-warn">
          This browser does not support speech synthesis, so announcements cannot be spoken. Every announcement is still listed as text on the dashboard.
        </p>
      )}
      {needsInteraction && (
        <p role="status" className="rounded-lg border border-info/30 bg-info/10 p-3 text-xs text-ink">
          The browser is waiting for you to interact with the page before it allows sound. Click anywhere, or press Test voice.
        </p>
      )}

      <Panel title="Playback" subtitle="Browser text-to-speech using voices installed on this device. No external voice service is used.">
        <div className="space-y-3">
          <Switch checked={settings.enabled} onChange={(v) => manager.updateSettings({ enabled: v })} label="Enable voice announcements" hint="When off, announcements are still shown as text." disabled={!supported} />
          <div className="flex flex-wrap gap-2">
            {silent ? (
              <button type="button" className="btn-primary" onClick={() => manager.resume()} disabled={!supported}>
                <Volume2 className="h-4 w-4" aria-hidden /> Resume voice
              </button>
            ) : (
              <button type="button" className="btn-ghost" onClick={() => manager.mute()} disabled={!supported}>
                <VolumeX className="h-4 w-4" aria-hidden /> Mute all
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => manager.test()} disabled={!supported}>Test voice</button>
            <button type="button" className="btn-quiet" onClick={() => manager.cancelAll()} disabled={!supported}>Stop and clear queue</button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="voice-lang" className="mb-1 block text-xs font-medium text-muted">Language</label>
              <select id="voice-lang" className="field" value={settings.lang} onChange={(e) => manager.updateSettings({ lang: e.target.value as VoiceLang })}>
                <option value="en">English</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </select>
              {settings.lang === "hi" && !hasHindiVoice && (
                <p className="mt-1 text-[11px] text-warn">No Hindi voice is installed in this browser, so announcements will be spoken and shown in English.</p>
              )}
            </div>
            <div>
              <label htmlFor="voice-voice" className="mb-1 block text-xs font-medium text-muted">Voice</label>
              <select
                id="voice-voice"
                className="field"
                value={settings.voiceURI[settings.lang] ?? ""}
                onChange={(e) => manager.setVoice(settings.lang, e.target.value || null)}
                disabled={langVoices.length === 0}
              >
                <option value="">{langVoices.length === 0 ? "No voice available" : `Automatic${effective ? ` (${effective.name})` : ""}`}</option>
                {langVoices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>{v.name} · {v.lang}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="voice-volume" className="mb-1 flex justify-between text-xs font-medium text-muted"><span>Volume</span><span className="font-mono">{Math.round(settings.volume * 100)}%</span></label>
              <input id="voice-volume" type="range" min={0} max={1} step={0.05} value={settings.volume} onChange={(e) => manager.updateSettings({ volume: Number(e.target.value) })} className="w-full" />
            </div>
            <div>
              <label htmlFor="voice-rate" className="mb-1 flex justify-between text-xs font-medium text-muted"><span>Speech speed</span><span className="font-mono">{settings.rate.toFixed(2)}×</span></label>
              <input id="voice-rate" type="range" min={0.5} max={1.6} step={0.05} value={settings.rate} onChange={(e) => manager.updateSettings({ rate: Number(e.target.value) })} className="w-full" />
            </div>
          </div>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Agents" subtitle="Choose which agents speak">
          <div className="space-y-2">
            {VOICE_AGENTS.map((agent) => (
              <Switch key={agent} checked={settings.agents[agent]} onChange={(v) => manager.setAgent(agent, v)} label={VOICE_AGENT_LABEL[agent]} />
            ))}
          </div>
        </Panel>
        <Panel title="Announcement levels" subtitle="Choose what is worth speaking">
          <div className="space-y-2">
            {(["critical", "important", "informational"] as VoicePriority[]).map((level) => (
              <Switch key={level} checked={settings.levels[level]} onChange={(v) => manager.setLevel(level, v)} label={PRIORITY_LABEL[level]} hint={LEVEL_HELP[level]} />
            ))}
          </div>
          <p className="mt-3 flex items-center gap-2 text-[11px] text-muted">
            <StatusBadge tone="neutral">Note</StatusBadge>
            Turning a level off only stops it being spoken. It still appears in the announcement list.
          </p>
        </Panel>
      </div>
    </div>
  );
}