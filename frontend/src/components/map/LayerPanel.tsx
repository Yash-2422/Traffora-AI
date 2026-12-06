import { Layers } from "lucide-react";
import { useState } from "react";
import type { MapLayers } from "./layers";

const ITEMS: { key: keyof MapLayers; label: string; hint: string }[] = [
  { key: "roads", label: "Road network", hint: "Lanes, junctions, connectors" },
  { key: "vehicles", label: "Vehicles", hint: "Live TraCI positions" },
  { key: "signals", label: "Traffic signals", hint: "SUMO signal state" },
  { key: "congestion", label: "Congestion", hint: "TrafficMind levels" },
  { key: "emergency", label: "Emergency", hint: "Vehicle, route, next junction" },
  { key: "parking", label: "Parking", hint: "Zones and destination" },
];

/** Layer switches. Each one maps to a real layer in LiveMap. */
export function LayerPanel({ layers, onChange }: { layers: MapLayers; onChange: (next: MapLayers) => void }) {
  const [open, setOpen] = useState(true);
  const activeCount = Object.values(layers).filter(Boolean).length;
  return (
    <div className="absolute left-3 top-3 z-[500] w-56 overflow-hidden rounded-xl border border-line bg-surface/95 shadow-pop backdrop-blur">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-semibold text-ink hover:bg-surface-3"
        aria-expanded={open}
      >
        <Layers className="h-4 w-4 text-brand" aria-hidden />
        Layers
        <span className="ml-auto rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-muted">
          {activeCount}/{ITEMS.length}
        </span>
      </button>
      {open && (
        <ul className="space-y-0.5 border-t border-line p-1.5">
          {ITEMS.map(({ key, label, hint }) => (
            <li key={key}>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-3">
                <input
                  type="checkbox"
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded"
                  checked={layers[key]}
                  onChange={(event) => onChange({ ...layers, [key]: event.target.checked })}
                />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-ink">{label}</span>
                  <span className="block text-[10px] leading-tight text-muted">{hint}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}