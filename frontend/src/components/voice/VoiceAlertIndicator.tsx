import { Volume2, VolumeX } from "lucide-react";
import { Link } from "react-router-dom";
import { useVoice } from "../../context/VoiceContext";

/** Top-bar entry to the Voice Control Center, plus a one-click mute. Shows real speaking state. */
export function VoiceAlertIndicator() {
  const { settings, supported, current, manager } = useVoice();
  const silent = !settings.enabled || settings.muted || !supported;
  const speaking = current !== null;
  const label = !supported ? "Voice unavailable in this browser" : silent ? "Voice is muted" : speaking ? "Speaking" : "Voice announcements on";
  return (
    <div className="flex items-center gap-1">
      <Link to="/voice" className="btn-ghost relative h-9 w-9 p-0" aria-label={`Voice Control Center. ${label}`} title={`Voice Control Center · ${label}`}>
        {silent ? <VolumeX className="h-4 w-4 text-muted" aria-hidden /> : <Volume2 className="h-4 w-4 text-brand" aria-hidden />}
        {speaking && !silent && <span className="absolute right-1.5 top-1.5 h-2 w-2 animate-pulse rounded-full bg-bad" aria-hidden />}
      </Link>
      {supported && (
        <button
          type="button"
          onClick={() => (silent ? manager.resume() : manager.mute())}
          className="btn-ghost hidden h-9 px-2.5 text-xs sm:inline-flex"
          aria-pressed={silent}
        >
          {silent ? "Resume voice" : "Mute"}
        </button>
      )}
    </div>
  );
}