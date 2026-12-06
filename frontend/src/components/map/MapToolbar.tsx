import { Maximize2, Minimize2, Minus, Plus, ScanSearch } from "lucide-react";
import type L from "leaflet";

/** Zoom, fit-to-network and full-screen. Every button acts on the live Leaflet map. */
export function MapToolbar({
  map,
  onFit,
  fullscreen,
  onToggleFullscreen,
  canFullscreen,
}: {
  map: L.Map | null;
  onFit: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  canFullscreen: boolean;
}) {
  const btn =
    "grid h-9 w-9 place-items-center text-ink transition-colors hover:bg-surface-3 disabled:opacity-40 first:rounded-t-lg last:rounded-b-lg";
  return (
    <div className="absolute right-3 top-3 z-[500] flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface/95 shadow-pop backdrop-blur" role="toolbar" aria-label="Map controls">
      <button type="button" className={btn} onClick={() => map?.zoomIn(0.5)} disabled={!map} aria-label="Zoom in" title="Zoom in">
        <Plus className="h-4 w-4" aria-hidden />
      </button>
      <button type="button" className={btn} onClick={() => map?.zoomOut(0.5)} disabled={!map} aria-label="Zoom out" title="Zoom out">
        <Minus className="h-4 w-4" aria-hidden />
      </button>
      <button type="button" className={btn} onClick={onFit} disabled={!map} aria-label="Fit whole network" title="Fit whole network">
        <ScanSearch className="h-4 w-4" aria-hidden />
      </button>
      {canFullscreen && (
        <button type="button" className={btn} onClick={onToggleFullscreen} aria-label={fullscreen ? "Exit full screen" : "Full screen"} title={fullscreen ? "Exit full screen" : "Full screen"}>
          {fullscreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
        </button>
      )}
    </div>
  );
}