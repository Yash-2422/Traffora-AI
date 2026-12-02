import { useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, Popup, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import { Car, Info, Siren } from "lucide-react";
import networkJson from "../data/network.json";
import type { NetworkData, VehicleSnapshot } from "../lib/types";
import { useAppData } from "../context/AppDataContext";
import { Panel } from "../components/Panel";
import { StatusPill, levelTone } from "../components/StatusPill";
import { EmptyBlock } from "../components/AsyncState";
import { EMPTY, int, isNumber, num, pct, titleCase } from "../lib/format";

const network = networkJson as unknown as NetworkData;

const LEVEL_COLORS: Record<string, string> = {
  HIGH: "#DC2626",
  MEDIUM: "#D97706",
  LOW: "#16A34A",
};

const DEFAULT_COLOR = "#94A3B8";

function vehicleIcon(vehicle: VehicleSnapshot, isSelected: boolean) {
  const color = vehicle.is_emergency ? "#DC2626" : "#2563EB";
  return L.divIcon({
    className: "traffora-vehicle-marker",
    html: `<div style="width:${isSelected ? 18 : 14}px;height:${isSelected ? 18 : 14}px;transform:rotate(${vehicle.angle_deg}deg);border-radius:50%;border:${isSelected ? 3 : 2}px solid ${isSelected ? "#7C3AED" : color};background:${color};box-shadow:0 1px 4px rgba(15,23,42,.35);position:relative;"><div style="position:absolute;left:50%;top:-5px;width:0;height:0;border-left:3px solid transparent;border-right:3px solid transparent;border-bottom:5px solid ${isSelected ? "#7C3AED" : color};transform:translateX(-50%)"></div></div>`,
    iconSize: [isSelected ? 18 : 14, isSelected ? 18 : 14],
    iconAnchor: [isSelected ? 9 : 7, isSelected ? 9 : 7],
  });
}

/**
 * The SUMO network is a planar coordinate system, not latitude/longitude.
 * Leaflet's CRS.Simple is used with `latLng = [y, x]` so the geometry is drawn
 * exactly as authored. No geographic projection is invented.
 */
const bounds = L.latLngBounds(
  [network.bounds.minY, network.bounds.minX],
  [network.bounds.maxY, network.bounds.maxX]
);

function FitBounds() {
  const map = useMap();
  useMemo(() => {
    map.fitBounds(bounds, { padding: [24, 24] });
  }, [map]);
  return null;
}

export function CityMap() {
  const { cityState, parking, loading, error } = useAppData();
  const [showEdges, setShowEdges] = useState(true);
  const [displayVehicles, setDisplayVehicles] = useState<VehicleSnapshot[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const previousVehicles = useRef<VehicleSnapshot[]>([]);
  const animationFrame = useRef<number | null>(null);

  useEffect(() => {
    const targets = cityState?.vehicles ?? [];
    const previous = previousVehicles.current;
    const previousById = new Map(previous.map((vehicle) => [vehicle.vehicle_id, vehicle]));
    const start = performance.now();
    const duration = 1600;

    if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current);

    const animate = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = progress * progress * (3 - 2 * progress);
      setDisplayVehicles(targets.map((target) => {
        const from = previousById.get(target.vehicle_id);
        if (!from) return { ...target };
        return {
          ...target,
          x: from.x + (target.x - from.x) * eased,
          y: from.y + (target.y - from.y) * eased,
          angle_deg: from.angle_deg + (target.angle_deg - from.angle_deg) * eased,
        };
      }));
      if (progress < 1) {
        animationFrame.current = requestAnimationFrame(animate);
      } else {
        previousVehicles.current = targets;
        animationFrame.current = null;
      }
    };

    if (previous.length === 0) previousVehicles.current = targets;
    animationFrame.current = requestAnimationFrame(animate);
    return () => {
      if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current);
    };
  }, [cityState?.vehicles]);

  const traffic = cityState?.traffic ?? null;
  const levels = traffic?.junction_levels ?? {};
  const emergencies = cityState?.emergency_vehicles ?? [];
  const zones = parking?.parking?.zones ?? cityState?.parking?.zones ?? [];
  const roadVehicleCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const vehicle of displayVehicles) {
      if (!vehicle.road_id) continue;
      counts[vehicle.road_id] = (counts[vehicle.road_id] ?? 0) + 1;
    }
    return counts;
  }, [displayVehicles]);

  const zoneById = useMemo(() => {
    const map = new Map<string, (typeof zones)[number]>();
    for (const zone of zones) map.set(zone.zone_id, zone);
    return map;
  }, [zones]);

  const emergencyRoutes = emergencies
    .map((vehicle) => {
      const points = vehicle.route
        .map((edgeId) => network.edges[edgeId])
        .filter((shape): shape is [number, number][] => Array.isArray(shape));
      const flat = points.flat().map(([x, y]) => [y, x] as [number, number]);
      return { vehicle, points: flat };
    })
    .filter((entry) => entry.points.length >= 2);

  const congestedCount = traffic?.congested_junctions.length ?? 0;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title="SUMO network · planar coordinates"
        subtitle={`${network.junctions.length} junctions · ${network.tlsJunctions.length} signalised · source: ${network.source}`}
        flush
        actions={
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500">
            <input
              type="checkbox"
              checked={showEdges}
              onChange={(event) => setShowEdges(event.target.checked)}
              className="h-3 w-3 accent-cyan-400"
            />
            Road geometry
          </label>
        }
        bodyClassName="p-0"
      >
        <div className="relative h-[520px] w-full overflow-hidden rounded-b-xl sm:h-[620px]">
          <MapContainer
            crs={L.CRS.Simple}
            bounds={bounds}
            minZoom={-3}
            maxZoom={3}
            zoomSnap={0.25}
            attributionControl={false}
            className="h-full w-full"
            style={{ background: "#F5F7FA" }}
          >
            <FitBounds />

            {showEdges &&
              Object.entries(network.edges).map(([id, shape]) => {
                const endpoint = network.edgeEnds?.[id]?.[1];
                const congestion = endpoint ? levels[endpoint] : undefined;
                const vehicleCount = roadVehicleCounts[id] ?? 0;
                const isCongested = congestion === "HIGH" || congestion === "MEDIUM";
                const color = congestion === "HIGH"
                  ? "#DC2626"
                  : congestion === "MEDIUM"
                    ? "#D97706"
                    : vehicleCount > 0
                      ? "#2563EB"
                      : "#CBD5E1";
                return (
                  <Polyline
                    key={id}
                    positions={shape.map(([x, y]) => [y, x] as [number, number])}
                    pathOptions={{
                      color,
                      weight: isCongested ? 5 : vehicleCount >= 5 ? 4 : 2,
                      opacity: isCongested || vehicleCount > 0 ? 0.95 : 0.9,
                    }}
                  >
                    {vehicleCount > 0 && (
                      <Tooltip sticky>{id} · {vehicleCount} live vehicle{vehicleCount === 1 ? "" : "s"}</Tooltip>
                    )}
                  </Polyline>
                );
              })}

            {/* Emergency routes (real edge IDs from the backend) */}
            {emergencyRoutes.map(({ vehicle, points }) => (
              <Polyline
                key={`route-${vehicle.event_id}`}
                positions={points}
                pathOptions={{ color: "#DC2626", weight: 4, opacity: 0.85, dashArray: "8 6" }}
              >
                <Tooltip sticky>{vehicle.vehicle_id} route ({vehicle.route.length} edges)</Tooltip>
              </Polyline>
            ))}

            {/* Junctions coloured by the backend's congestion level */}
            {network.junctions.map((junction) => {
              const level = levels[junction.id];
              const isTls = junction.type === "traffic_light";
              const signal = cityState?.signals?.[junction.id];
              const color = level ? (LEVEL_COLORS[level] ?? DEFAULT_COLOR) : DEFAULT_COLOR;
              return (
                <CircleMarker
                  key={junction.id}
                  center={[junction.y, junction.x]}
                  radius={isTls ? 7 : 4}
                  pathOptions={{
                    color,
                    fillColor: color,
                    fillOpacity: level ? 0.85 : 0.35,
                    weight: isTls ? 2 : 1,
                  }}
                >
                  <Tooltip direction="top" offset={[0, -6]}>
                    <span className="font-mono text-[11px]">{junction.id}</span>
                    {isTls ? " · TLS" : ""}
                    {level ? ` · ${level}` : " · no data"}
                  </Tooltip>
                  <Popup>
                    <div className="space-y-1">
                      <p className="font-semibold">{junction.id}</p>
                      <p>Type: {junction.type}</p>
                      <p>Congestion: {level ? titleCase(level) : "not reported"}</p>
                      {signal && (
                        <>
                          <p>Phase: {signal.phase_index} · {signal.phase_kind}</p>
                          <p>Remaining: {signal.remaining_s.toFixed(0)} s</p>
                          <p>SUMO state: <span className="font-mono">{signal.state}</span></p>
                        </>
                      )}
                      <p className="font-mono text-[10px] text-slate-500">
                        x={junction.x} y={junction.y}
                      </p>
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}

            {/* Parking zones: coordinates from the orchestrator's zones.json */}
            {network.parkingZones.map((zone) => {
              const live = zoneById.get(zone.zone_id);
              const occupancy = live?.occupancy_pct;
              const color = !isNumber(occupancy)
                ? "#64748b"
                : occupancy >= 90
                  ? "#DC2626"
                  : occupancy >= 70
                    ? "#D97706"
                    : "#2563EB";
              return (
                <CircleMarker
                  key={zone.zone_id}
                  center={[zone.y, zone.x]}
                  radius={9}
                  pathOptions={{ color, fillColor: color, fillOpacity: 0.35, weight: 2 }}
                >
                  <Tooltip direction="top" offset={[0, -8]}>
                    {zone.name} · {isNumber(occupancy) ? `${occupancy.toFixed(0)}%` : "no data"}
                  </Tooltip>
                  <Popup>
                    <div className="space-y-1">
                      <p className="font-semibold">{zone.name}</p>
                      <p>Zone: {zone.zone_id}</p>
                      <p>Capacity: {zone.capacity}</p>
                      <p>Occupied: {live ? live.occupied : EMPTY}</p>
                      <p>Available: {live ? live.available : EMPTY}</p>
                      <p>Occupancy: {isNumber(occupancy) ? `${occupancy.toFixed(1)}%` : "not reported"}</p>
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}

            {/* Destinations (hospital POI from zones.json) */}
            {network.destinations.map((destination) => (
              <CircleMarker
                key={destination.id}
                center={[destination.y, destination.x]}
                radius={6}
                pathOptions={{ color: "#7C3AED", fillColor: "#7C3AED", fillOpacity: 0.5, weight: 2 }}
              >
                <Tooltip direction="top" offset={[0, -6]}>{destination.name}</Tooltip>
              </CircleMarker>
            ))}

            {/* Live vehicles: exact TraCI positions, interpolated only between real snapshots. */}
            {displayVehicles.map((vehicle) => {
              const isSelected = selectedVehicleId === vehicle.vehicle_id;
              return (
                <Marker
                  key={vehicle.vehicle_id}
                  position={[vehicle.y, vehicle.x]}
                  icon={vehicleIcon(vehicle, isSelected)}
                  eventHandlers={{
                    click: () => setSelectedVehicleId(vehicle.vehicle_id),
                  }}
                >
                  <Tooltip direction="top" offset={[0, -8]} opacity={0.95}>
                    <span className="font-mono text-[10px]">
                      {vehicle.vehicle_id} · {vehicle.speed_mps.toFixed(1)} m/s
                    </span>
                  </Tooltip>
                </Marker>
              );
            })}

          </MapContainer>

          {/* Legend */}
          <div className="pointer-events-none absolute bottom-3 left-3 z-[400] rounded-lg border border-slate-300 bg-white/90 p-2.5 backdrop-blur">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Legend
            </p>
            <ul className="space-y-1 text-[10px] text-slate-700">
              <LegendItem color="#16A34A" label="Low congestion" />
              <LegendItem color="#D97706" label="Medium congestion" />
              <LegendItem color="#DC2626" label="High congestion / emergency" />
              <LegendItem color="#2563EB" label="Parking zone" />
              <LegendItem color="#7C3AED" label="Destination (hospital)" />
            </ul>
          </div>
        </div>
      </Panel>

      <div className="space-y-4">
        <Panel
          title="Live vehicles"
          subtitle="Positions reported by SUMO / TraCI"
          actions={
            <StatusPill tone={displayVehicles.length ? "info" : "neutral"}>
              {displayVehicles.length}
            </StatusPill>
          }
        >
          {selectedVehicleId ? (() => {
            const vehicle = displayVehicles.find((item) => item.vehicle_id === selectedVehicleId);
            return vehicle ? (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Vehicle ID</dt>
                  <dd className="mt-0.5 break-all font-mono font-semibold text-slate-800">{vehicle.vehicle_id}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Type</dt>
                  <dd className="mt-0.5 text-slate-800">{vehicle.vehicle_type ?? EMPTY}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Speed</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">{vehicle.speed_mps.toFixed(1)} m/s</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Heading</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">{vehicle.angle_deg.toFixed(0)}°</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Road</dt>
                  <dd className="mt-0.5 break-all font-mono text-slate-800">{vehicle.road_id ?? EMPTY}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Lane</dt>
                  <dd className="mt-0.5 break-all font-mono text-slate-800">{vehicle.lane_id ?? EMPTY}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Waiting</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">{vehicle.waiting_time_s.toFixed(1)} s</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Distance</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">{vehicle.distance_travelled_m.toFixed(0)} m</dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-slate-500">The selected vehicle is no longer in the network.</p>
            );
          })() : (
            <p className="text-xs text-slate-500">
              Select a vehicle on the map to inspect its live SUMO data.
            </p>
          )}
        </Panel>

        <Panel title="Map data sources" subtitle="No coordinates are fabricated">
          <ul className="space-y-2 text-[11px] leading-relaxed text-slate-500">
            <li className="flex gap-2">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden />

            <span>Junction and road geometry is exported from the real SUMO network
              <span className="font-mono text-slate-500">grid3x3.net.xml</span> by
              <span className="font-mono text-slate-500"> simulation/orchestrator/export_frontend_network.py</span>.</span>

          </li>
            <li className="flex gap-2">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden />

            <span>Congestion colours come from <span className="font-mono">city-state.traffic.junction_levels</span>.</span>

          </li>
            <li className="flex gap-2">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden />

            <span>Parking positions come from the orchestrator's
              <span className="font-mono"> scenarios/zones.json</span>; occupancy from the API.</span>

          </li>
            <li className="flex gap-2">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden />

            <span>Live vehicle positions come from <span className="font-mono">city-state.vehicles</span>.
              Emergency route polylines still use the route edge IDs reported by GreenCorridor.</span>

          </li>
          </ul>
        </Panel>

        <Panel
          title="Congestion by junction"
          subtitle="city-state.traffic.junction_levels"
          actions={<StatusPill tone={levelTone(traffic?.congestion_level)}>{titleCase(traffic?.congestion_level ?? "no data")}</StatusPill>}
        >
          {Object.keys(levels).length === 0 ? (
            <EmptyBlock
              title="No junction levels reported"
              description="Start the simulation and advance it so TrafficMind can publish congestion levels."
            />
          ) : (
            <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
              {Object.entries(levels)
                .sort((a, b) => {
                  const rank = (level: string) => (level === "HIGH" ? 0 : level === "MEDIUM" ? 1 : 2);
                  return rank(a[1]) - rank(b[1]) || a[0].localeCompare(b[0]);
                })
                .map(([junction, level]) => (
                  <div
                    key={junction}
                    className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5"
                  >
                    <span className="font-mono text-xs text-slate-700">{junction}</span>
                    <StatusPill tone={levelTone(level)}>{titleCase(level)}</StatusPill>
                  </div>
                ))}
            </div>
          )}
          <p className="mt-2 text-[10px] text-slate-500">
            {congestedCount} junction{congestedCount === 1 ? "" : "s"} at MEDIUM or HIGH
          </p>
        </Panel>

        <Panel title="Parking zones" subtitle="city-state.parking.zones">
          {network.parkingZones.length === 0 ? (
            <p className="text-xs text-slate-500">No parking zones in the network file.</p>
          ) : (
            <ul className="space-y-1.5">
              {network.parkingZones.map((zone) => {
                const live = zoneById.get(zone.zone_id);
                return (
                  <li
                    key={zone.zone_id}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Car className="h-3 w-3 shrink-0 text-accent" aria-hidden />
                      <span className="truncate text-xs text-slate-700">{zone.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">
                      {live ? `${live.available}/${live.capacity}` : "—"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel
          title="Emergency vehicles"
          subtitle="city-state.emergency_vehicles"
          actions={
            <StatusPill tone={emergencies.length ? "bad" : "neutral"} dot>
              {emergencies.length} active
            </StatusPill>
          }
        >
          {emergencies.length === 0 ? (
            <p className="text-xs text-slate-500">
              No active emergency vehicles{loading ? " (loading…)" : ""}.
              {error ? ` ${error.message}` : ""}
            </p>
          ) : (
            <ul className="space-y-2">
              {emergencies.map((vehicle) => (
                <li
                  key={vehicle.event_id}
                  className="rounded-md border border-rose-500/20 bg-rose-500/[0.06] p-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
                      <Siren className="h-3 w-3" aria-hidden />
                      {vehicle.vehicle_id}
                    </span>
                    <span className="font-mono text-[10px] text-red-700/80">
                      {vehicle.tls_id ?? "no TLS"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-slate-500">
                    {num(vehicle.distance_m, 0)} m · ETA {num(vehicle.eta_s, 0)} s ·{" "}
                    {vehicle.route.length} edges
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Network summary" subtitle="Exported geometry">
          <dl className="space-y-1.5 text-xs">
            <SummaryRow label="Junctions" value={int(network.junctions.length)} />
            <SummaryRow label="Signalised" value={int(network.tlsJunctions.length)} />
            <SummaryRow label="Road edges" value={int(Object.keys(network.edges).length)} />
            <SummaryRow label="Parking zones" value={int(network.parkingZones.length)} />
            <SummaryRow
              label="Extent"
              value={`${network.bounds.maxX - network.bounds.minX} × ${
                network.bounds.maxY - network.bounds.minY
              } m`}
            />
            <SummaryRow label="Overall occupancy" value={pct(parking?.occupancy_pct)} />
          </dl>
        </Panel>
      </div>
    </div>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      {label}
    </li>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-mono text-slate-700">{value}</dd>
    </div>
  );
}