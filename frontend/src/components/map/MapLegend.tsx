import type { MapLayers } from "./layers";

function Dot({ color, label, ring = false }: { color: string; label: string; ring?: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={ring ? { border: `2px solid ${color}` } : { backgroundColor: color }}
        aria-hidden
      />
      {label}
    </li>
  );
}

/** Legend that lists only the layers that are switched on. */
export function MapLegend({ layers }: { layers: MapLayers }) {
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-[500] max-w-[200px] rounded-xl border border-line bg-surface/95 p-3 shadow-pop backdrop-blur">
      <p className="eyebrow mb-2">Legend</p>
      <ul className="space-y-1.5 text-[11px] text-ink">
        {layers.congestion && (
          <>
            <Dot color="rgb(var(--ok))" label="Low congestion" />
            <Dot color="rgb(var(--warn))" label="Medium congestion" />
            <Dot color="rgb(var(--bad))" label="High congestion" />
          </>
        )}
        {layers.signals && (
          <li className="flex items-center gap-2">
            <span className="flex gap-0.5" aria-hidden>
              <i className="h-2 w-2 rounded-full bg-bad" />
              <i className="h-2 w-2 rounded-full bg-warn" />
              <i className="h-2 w-2 rounded-full bg-ok" />
            </span>
            Signal state (SUMO)
          </li>
        )}
        {layers.vehicles && <Dot color="rgb(var(--map-vehicle))" label="Vehicle" />}
        {layers.emergency && <Dot color="rgb(var(--bad))" label="Emergency vehicle / route" ring />}
        {layers.parking && (
          <>
            <Dot color="rgb(var(--brand))" label="Parking zone" ring />
            <Dot color="rgb(var(--violet))" label="Destination" />
          </>
        )}
      </ul>
    </div>
  );
}