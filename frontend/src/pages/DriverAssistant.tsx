import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, Car, LocateOff, MapPin, Navigation, Star } from "lucide-react";
import networkJson from "../data/network.json";
import type { NetworkData, ParkingAnalytics, ParkingRecommendation, ParkingZone } from "../lib/types";
import { useAppData } from "../context/AppDataContext";
import { getParkingAnalytics } from "../lib/services";
import { PageHeader } from "../components/PageHeader";
import { Panel } from "../components/Panel";
import { StatusBadge as StatusPill, levelTone } from "../components/ui/StatusBadge";
import { EmptyState as EmptyBlock } from "../components/AsyncState";
import { LiveMap } from "../components/map/LiveMap";
import type { MapLayers, MapSelection } from "../components/map/layers";
import { EMPTY, int, metres, pct } from "../lib/format";

const network = networkJson as unknown as NetworkData;
const ROUTE_LAYERS: MapLayers = { roads: true, congestion: true, signals: false, vehicles: false, emergency: false, parking: true };

function crowFlies(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Driver-facing view of ParkSense. Everything shown comes from the orchestrator (zones, availability, ParkSense's
 * ranking. The backend derives routes from the loaded SUMO network when possible; straight-line distances are
 * labelled separately. There is no real mobile app or push channel behind the notification.
 */
export function DriverAssistant() {
  const { cityState, parking } = useAppData();
  const [destinationParking, setDestinationParking] = useState<ParkingAnalytics | null>(null);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const state = destinationParking?.parking ?? parking?.parking ?? cityState?.parking ?? null;
  const zones: ParkingZone[] = state?.zones ?? [];
  const recs: ParkingRecommendation[] = destinationParking?.parking?.recommendations ?? state?.recommendations ?? [];

  const [startId, setStartId] = useState<string>(network.junctions.find((j) => j.type === "traffic_light")?.id ?? network.junctions[0]?.id ?? "");
  const [destId, setDestId] = useState<string>(network.destinations[0]?.id ?? "");
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!startId || !destId) return () => { active = false; };
    getParkingAnalytics(destId, startId)
      .then((result) => {
        if (!active) return;
        setDestinationParking(result);
        setRecommendationError(null);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRecommendationError(error instanceof Error ? error.message : String(error));
      });
    return () => { active = false; };
  }, [startId, destId, cityState?.timestamp_s]);

  const destination = network.destinations.find((d) => d.id === destId);
  const coords = useMemo(() => new Map(network.parkingZones.map((z) => [z.zone_id, z])), []);
  const recById = useMemo(() => new Map(recs.map((r) => [r.zone_id, r])), [recs]);

  const rows = zones
    .map((zone) => {
      const c = coords.get(zone.zone_id);
      return {
        zone,
        rec: recById.get(zone.zone_id),
        toDest: destination && c ? crowFlies(destination.x, destination.y, c.x, c.y) : null,
      };
    })
    .sort((a, b) => (a.rec?.rank ?? 99) - (b.rec?.rank ?? 99) || (a.toDest ?? 1e9) - (b.toDest ?? 1e9));

  const selectedRec = selected ? recById.get(selected) : undefined;
  const mapSelection: MapSelection = selected ? { type: "zone", id: selected } : null;

  const top = recs.slice().sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0];
  const topZone = top ? zones.find((z) => z.zone_id === top.zone_id) : undefined;

  return (
    <>
    <PageHeader title="Driver Assistant" subtitle="Parking guidance from ParkSense, driven by the live simulation." controls={false} />
    <div className="grid gap-4 xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
    <div className="space-y-4">
      <Panel title="Your trip" subtitle="Parking guidance from ParkSense, driven by the live simulation">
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
          <p className="flex items-start gap-2 rounded-md border border-line bg-surface-2 p-2 text-[11px] text-muted">
            <LocateOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            GPS is not offered: the simulated city uses its own planar coordinates and has no latitude/longitude, so a phone
            location cannot be placed on it. Pick a junction instead (demonstration input).
          </p>
        </div>
      </Panel>

      {recommendationError && (
        <p role="status" className="rounded-md border border-warn/30 bg-warn/10 p-3 text-xs text-warn">
          Could not refresh destination-specific recommendations: {recommendationError}. Showing the last available parking snapshot where possible.
        </p>
      )}

      {top && topZone ? (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-brand/30 bg-brand/10 p-3">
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
            {rows.map(({ zone, rec, toDest }) => {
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
                      <Item label="To destination (straight-line)" value={rec ? metres(rec.distance_m) : toDest != null ? `${metres(toDest)}*` : EMPTY} />
                      <Item label="Route from start" value={rec?.route_distance_m != null ? metres(rec.route_distance_m) : "Unavailable"} />
                      <Item label="Route congestion" value={rec?.route_congestion_level
                        ? `${rec.route_congestion_level.toLowerCase()}${rec.route_traffic_coverage_pct != null ? ` · ${Math.round(rec.route_traffic_coverage_pct)}% measured` : ""}`
                        : "Unavailable"} />
                    </dl>
                  </button>
                  {isSel && (
                    <div className="mt-3 space-y-2 rounded-md border border-line bg-surface-2 p-3 text-xs text-ink">
                      <p className="font-semibold">Why {rec ? "ParkSense ranks it" : "it is listed"} this way</p>
                      <ul className="list-disc space-y-0.5 pl-4 text-muted">
                        <li>{int(zone.available)} of {int(zone.capacity)} spaces available ({pct(zone.occupancy_pct, 0)} occupied).</li>
                        {rec && <li>{metres(rec.distance_m)} straight-line from the destination; current demand: {rec.current_demand_level ?? zone.current_demand_level ?? "unavailable"}.</li>}
                        {rec && <li>{rec.demand_level && rec.demand_level !== "Unknown"
                          ? `Experimental demand forecast: ${rec.demand_level}.`
                          : "Validated demand forecast: unavailable."}</li>}
                        {zone.demand_level && !rec && <li>Experimental demand forecast: {zone.demand_level}.</li>}
                        {rec?.reason && <li>{rec.reason}</li>}
                        {rec?.alternative_to && <li>Suggested instead of {rec.alternative_to}.</li>}
                        <li>Zone-specific suitability attributes: unavailable in the configured parking data.</li>
                        <li>Parking cost: not available (not modelled).</li>
                      </ul>
                      {rec?.route_edges?.length ? (
                        <p className="text-[11px] text-muted">
                          Connected SUMO network path from {startId}: {rec.route_edges.length} road edges. Travel time is unavailable.
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted">Driving route is unavailable for this selection.</p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Link className="btn-ghost" to="/map" state={{
                          parkingZoneId: zone.zone_id,
                          routeEdges: rec?.route_edges ?? [],
                        }}><MapPin className="h-4 w-4" aria-hidden />Show on city map</Link>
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

    <Panel className="xl:sticky xl:top-20 xl:self-start" title="Route and zones" subtitle={selectedRec?.route_edges?.length ? `Connected SUMO path from ${startId}: ${selectedRec.route_edges.length} road edges` : "Select a zone to see its route when ParkSense reports one"} flush>
      <LiveMap
        layers={ROUTE_LAYERS}
        selection={mapSelection}
        onSelect={(sel) => setSelected(sel?.type === "zone" ? sel.id : null)}
        highlightEdges={selectedRec?.route_edges ?? []}
        highlightZoneId={selected}
        height="clamp(340px, 60vh, 560px)"
        className="border-t border-line"
        legend={false}
      />
    </Panel>
    </div>
    </>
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