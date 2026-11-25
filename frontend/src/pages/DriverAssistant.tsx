import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, Car, LocateOff, MapPin, Navigation, Star } from "lucide-react";
import networkJson from "../data/network.json";
import type { NetworkData, ParkingRecommendation, ParkingZone } from "../lib/types";
import { useAppData } from "../context/AppDataContext";
import { Panel } from "../components/Panel";
import { StatusPill, levelTone } from "../components/StatusPill";
import { EmptyBlock } from "../components/AsyncState";
import { EMPTY, int, metres, pct } from "../lib/format";

const network = networkJson as unknown as NetworkData;

function crowFlies(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Driver-facing view of ParkSense. Everything shown comes from the orchestrator (zones, availability, ParkSense's
 * ranking). The only calculation here is the straight-line distance in simulation metres from the chosen start
 * junction, which is labelled as such. There is no real mobile app or push channel behind the notification.
 */
export function DriverAssistant() {
  const { cityState, parking } = useAppData();
  const state = parking?.parking ?? cityState?.parking ?? null;
  const zones: ParkingZone[] = state?.zones ?? [];
  const recs: ParkingRecommendation[] = state?.recommendations ?? [];

  const [startId, setStartId] = useState<string>(network.junctions.find((j) => j.type === "traffic_light")?.id ?? network.junctions[0]?.id ?? "");
  const [destId, setDestId] = useState<string>(network.destinations[0]?.id ?? "");
  const [selected, setSelected] = useState<string | null>(null);

  const start = network.junctions.find((j) => j.id === startId);
  const destination = network.destinations.find((d) => d.id === destId);
  const coords = useMemo(() => new Map(network.parkingZones.map((z) => [z.zone_id, z])), []);
  const recById = useMemo(() => new Map(recs.map((r) => [r.zone_id, r])), [recs]);

  const rows = zones
    .map((zone) => {
      const c = coords.get(zone.zone_id);
      return {
        zone,
        rec: recById.get(zone.zone_id),
        fromYou: start && c ? crowFlies(start.x, start.y, c.x, c.y) : null,
        toDest: destination && c ? crowFlies(destination.x, destination.y, c.x, c.y) : null,
      };
    })
    .sort((a, b) => (a.rec?.rank ?? 99) - (b.rec?.rank ?? 99) || (a.toDest ?? 1e9) - (b.toDest ?? 1e9));

  const top = recs.slice().sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0];
  const topZone = top ? zones.find((z) => z.zone_id === top.zone_id) : undefined;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Panel title="Driver Parking Assistant" subtitle="Parking guidance from ParkSense, driven by the live simulation">
        <div className="space-y-3">
          <label className="block text-xs font-medium text-muted">
            Your location (simulation junction)
            <select className="field mt-1" value={startId} onChange={(e) => setStartId(e.target.value)}>
              {network.junctions.map((j) => <option key={j.id} value={j.id}>{j.id}{j.type === "traffic_light" ? " (signalised)" : ""}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Destination
            <select className="field mt-1" value={destId} onChange={(e) => setDestId(e.target.value)} disabled={network.destinations.length === 0}>
              {network.destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <p className="flex items-start gap-2 rounded-md border border-line bg-app p-2 text-[11px] text-muted">
            <LocateOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            GPS is not offered: the simulated city uses its own planar coordinates and has no latitude/longitude, so a phone
            location cannot be placed on it. Pick a junction instead (demonstration input).
          </p>
        </div>
      </Panel>

      {top && topZone ? (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-brand/30 bg-brand-soft p-3">
          <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
          <div className="text-sm text-ink">
            <p className="font-semibold">Recommended parking: {top.name} — {int(top.available)} spaces available.</p>
            <p className="mt-0.5 text-xs text-muted">In-app notice only. No push notification or mobile app exists yet.</p>
          </div>
        </div>
      ) : (
        <EmptyBlock title="No recommendation yet" description="ParkSense has not produced a recommendation. Start the simulation and wait for the first parking update." />
      )}

      <Panel title="Parking near your destination" subtitle={destination ? `Ranked by ParkSense for ${destination.name}` : undefined} flush>
        {rows.length === 0 ? (
          <div className="p-4"><EmptyBlock title="No parking zones reported" description="Zones appear once the simulation is running." /></div>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map(({ zone, rec, fromYou, toDest }) => {
              const isSel = selected === zone.zone_id;
              return (
                <li key={zone.zone_id} className="p-3">
                  <button type="button" className="w-full text-left" onClick={() => setSelected(isSel ? null : zone.zone_id)} aria-expanded={isSel}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                        <Car className="h-4 w-4 text-brand" aria-hidden />{zone.name}
                        {rec?.rank === 1 && <StatusPill tone="accent"><Star className="h-3 w-3" aria-hidden />Recommended</StatusPill>}
                        {rec?.is_alternative && <StatusPill tone="info">Alternative</StatusPill>}
                      </span>
                      <StatusPill tone={levelTone(zone.available === 0 ? "HIGH" : zone.occupancy_pct >= 80 ? "MEDIUM" : "LOW")}>
                        {zone.available === 0 ? "Full" : `${int(zone.available)} free`}
                      </StatusPill>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4">
                      <Item label="Occupancy" value={pct(zone.occupancy_pct, 0)} />
                      <Item label="To destination" value={rec ? metres(rec.distance_m) : toDest != null ? `${metres(toDest)}*` : EMPTY} />
                      <Item label="From you" value={fromYou != null ? `${metres(fromYou)}*` : EMPTY} />
                      <Item label="Travel time" value={rec?.eta_seconds != null ? `${Math.round(rec.eta_seconds)} s` : "Not available"} />
                    </dl>
                  </button>
                  {isSel && (
                    <div className="mt-3 space-y-2 rounded-md border border-line bg-app p-3 text-xs text-ink">
                      <p className="font-semibold">Why {rec ? "ParkSense ranks it" : "it is listed"} this way</p>
                      <ul className="list-disc space-y-0.5 pl-4 text-muted">
                        <li>{int(zone.available)} of {int(zone.capacity)} spaces available ({pct(zone.occupancy_pct, 0)} occupied).</li>
                        {rec && <li>{metres(rec.distance_m)} from the destination; expected demand: {rec.demand_level}.</li>}
                        {zone.demand_level && !rec && <li>Expected demand: {zone.demand_level}.</li>}
                        {rec?.reason && <li>{rec.reason}</li>}
                        {rec?.alternative_to && <li>Suggested instead of {rec.alternative_to}.</li>}
                        <li>Parking cost: not available (not modelled).</li>
                      </ul>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Link className="btn-ghost" to="/map"><MapPin className="h-4 w-4" aria-hidden />Show on city map</Link>
                        <button type="button" className="btn-ghost" disabled title="The simulated city has no geographic coordinates, so no navigation link can be built.">
                          <Navigation className="h-4 w-4" aria-hidden />Open navigation
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="border-t border-line p-3 text-[11px] text-muted">
          * Straight-line distance in simulation metres from SUMO coordinates, not driving distance. Availability and ranking come from ParkSense.
        </p>
      </Panel>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}