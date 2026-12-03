import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { CircleMarker, MapContainer, Polyline, Popup, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import { Car, Info, Siren } from "lucide-react";
import networkJson from "../data/network.json";
import type { NetworkData } from "../lib/types";
import { useAppData } from "../context/AppDataContext";
import { Panel } from "../components/Panel";
import { StatusPill, levelTone } from "../components/StatusPill";
import { EmptyBlock } from "../components/AsyncState";
import { LiveVehicleLayer } from "../components/LiveVehicleLayer";
import { RoadNetworkLayer } from "../components/RoadNetworkLayer";
import { EmergencyCommandPanel } from "../components/EmergencyCommandPanel";
import { activeEmergencyVehicles } from "../lib/derive";
import { EMPTY, int, isNumber, num, pct, titleCase } from "../lib/format";

const network = networkJson as unknown as NetworkData;

const LEVEL_COLORS: Record<string, string> = {
  HIGH: "#DC2626",
  MEDIUM: "#D97706",
  LOW: "#16A34A",
};

const DEFAULT_COLOR = "#94A3B8";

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
  const { cityState, parking, decisions, loading, refreshing, error, lastUpdated } = useAppData();
  const location = useLocation();
  const [showEdges, setShowEdges] = useState(true);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const mapSelection = location.state as { parkingZoneId?: unknown; routeEdges?: unknown } | null;
  const selectedParkingZoneId = typeof mapSelection?.parkingZoneId === "string" ? mapSelection.parkingZoneId : null;
  const selectedParkingRoute = Array.isArray(mapSelection?.routeEdges)
    ? mapSelection.routeEdges.filter((edge): edge is string => typeof edge === "string")
    : [];
  const parkingRoutePoints = selectedParkingRoute
    .map((edgeId) => network.edges[edgeId])
    .filter((shape): shape is [number, number][] => Array.isArray(shape))
    .flat()
    .map(([x, y]) => [y, x] as [number, number]);

  useEffect(() => {
    if (!cityState?.simulation_running) setSelectedVehicleId(null);
  }, [cityState?.simulation_running]);

  const traffic = cityState?.traffic ?? null;
  const levels = traffic?.junction_levels ?? {};
  const emergencies = cityState?.emergency_vehicles ?? [];
  const liveVehicles = cityState?.simulation_running ? cityState.vehicles ?? [] : [];
  const activeEmergencies = activeEmergencyVehicles(emergencies, Boolean(cityState?.simulation_running));
  const activeEmergency = activeEmergencies[0] ?? null;
  const activeEmergencySnapshot = activeEmergency
    ? liveVehicles.find((vehicle) => vehicle.vehicle_id === activeEmergency.vehicle_id) ?? null
    : null;
  const latestEmergencyDecision = activeEmergency
    ? decisions.find((decision) => decision.signal_actions.some(
        (action) => action.emergency_vehicle_id === activeEmergency.vehicle_id
      )) ?? null
    : null;
  const emergencyVehicleIds = activeEmergencies.map((vehicle) => vehicle.vehicle_id);
  const edgeLevels = traffic?.edge_levels ?? {};
  const zones = parking?.parking?.zones ?? cityState?.parking?.zones ?? [];
  const roadVehicleCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const vehicle of liveVehicles) {
      if (!vehicle.road_id) continue;
      counts[vehicle.road_id] = (counts[vehicle.road_id] ?? 0) + 1;
    }
    return counts;
  }, [liveVehicles]);

  const zoneById = useMemo(() => {
    const map = new Map<string, (typeof zones)[number]>();
    for (const zone of zones) map.set(zone.zone_id, zone);
    return map;
  }, [zones]);

  const emergencyRoutes = activeEmergencies
    .map((vehicle) => {
      const route = liveVehicles.find((snapshot) => snapshot.vehicle_id === vehicle.vehicle_id)?.route_edges ?? [];
      const points = route
        .map((edgeId) => network.edges[edgeId])
        .filter((shape): shape is [number, number][] => Array.isArray(shape));
      const flat = points.flat().map(([x, y]) => [y, x] as [number, number]);
      return { vehicle, route, points: flat };
    })
    .filter((entry) => entry.points.length >= 2);
  const nextEmergencyIntersections = activeEmergencies.flatMap((vehicle) => {
    const tlsId = vehicle.upcoming_tls?.[0] ?? vehicle.current_tls ?? vehicle.tls_id;
    const junction = tlsId ? network.junctions.find((item) => item.id === tlsId) : undefined;
    return junction ? [{
      vehicle,
      junction,
      label: vehicle.upcoming_tls?.[0] ? "Next upcoming intersection"
        : vehicle.current_tls ? "Current intersection" : "Target intersection",
    }] : [];
  });

  const congestedCount = traffic?.congested_junctions.length ?? 0;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title="SUMO network · planar coordinates"
        subtitle={`${network.junctions.length} junctions · ${network.tlsJunctions.length} signalised · source: ${network.source}`}
        flush
        actions={
          <div className="flex items-center gap-3">
            <StatusPill
              tone={!cityState ? "neutral" : error ? "warn" : cityState.simulation_running ? "good" : "neutral"}
              dot
            >
              {!cityState ? "No snapshot" : error ? "Refresh issue" : cityState.simulation_running ? "Running" : "Stopped"}
            </StatusPill>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500">
              <input
                type="checkbox"
                checked={showEdges}
                onChange={(event) => setShowEdges(event.target.checked)}
                className="h-3 w-3 accent-cyan-400"
              />
              Road geometry
            </label>
          </div>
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

            <RoadNetworkLayer
              network={network}
              showRoads={showEdges}
              edgeLevels={edgeLevels}
              edgeDensity={traffic?.edge_density_veh_per_km ?? {}}
              edgeOccupancy={traffic?.edge_occupancy_pct ?? {}}
              junctionLevels={levels}
              vehicleCounts={roadVehicleCounts}
              signals={cityState?.signals ?? {}}
            />

            {/* Emergency routes (real edge IDs from the backend) */}
            {emergencyRoutes.map(({ vehicle, route, points }) => (
              <Polyline
                key={`route-${vehicle.vehicle_id}`}
                positions={points}
                pathOptions={{ color: "#DC2626", weight: 4, opacity: 0.85, dashArray: "8 6" }}
              >
                <Tooltip sticky>{vehicle.vehicle_id} SUMO route ({route.length} edges)</Tooltip>
              </Polyline>
            ))}

            {parkingRoutePoints.length >= 2 && (
              <Polyline
                positions={parkingRoutePoints}
                pathOptions={{ color: "#2563EB", weight: 5, opacity: 0.9 }}
              >
                <Tooltip sticky>Selected connected ParkSense SUMO path ({selectedParkingRoute.length} edges)</Tooltip>
              </Polyline>
            )}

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
                  radius={isTls ? 3 : 2}
                  pathOptions={{
                    color,
                    fillColor: color,
                    fillOpacity: level ? 0.9 : 0.4,
                    weight: 1,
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

            {nextEmergencyIntersections.map(({ vehicle, junction, label }) => (
              <CircleMarker
                key={`emergency-next-${vehicle.vehicle_id}-${junction.id}`}
                center={[junction.y, junction.x]}
                radius={11}
                pathOptions={{
                  color: "#DC2626",
                  fillColor: "#FEE2E2",
                  fillOpacity: 0.32,
                  weight: 3,
                  dashArray: "4 3",
                }}
              >
                <Tooltip direction="top" offset={[0, -8]}>
                  {vehicle.vehicle_id} · {label} {junction.id}
                  {vehicle.upcoming_eta_s?.[junction.id] != null
                    ? ` · ETA ${vehicle.upcoming_eta_s[junction.id].toFixed(1)} s`
                    : ""}
                </Tooltip>
              </CircleMarker>
            ))}

            {/* Parking zones: coordinates from the orchestrator's zones.json */}
            {network.parkingZones.map((zone) => {
              const live = zoneById.get(zone.zone_id);
              const occupancy = live?.occupancy_pct;
              const selected = zone.zone_id === selectedParkingZoneId;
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
                  radius={selected ? 13 : 9}
                  pathOptions={{
                    color: selected ? "#1D4ED8" : color,
                    fillColor: selected ? "#DBEAFE" : color,
                    fillOpacity: selected ? 0.75 : 0.35,
                    weight: selected ? 4 : 2,
                  }}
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
            <LiveVehicleLayer
              vehicles={liveVehicles}
              selectedVehicleId={selectedVehicleId}
              onSelect={setSelectedVehicleId}
              emergencyVehicleIds={emergencyVehicleIds}
            />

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
          {(error || (!cityState && !loading)) && (
            <div className="absolute left-3 right-3 top-3 z-[400] rounded-lg border border-amber-300 bg-white/95 px-3 py-2 text-[11px] text-amber-900 shadow-sm sm:left-auto sm:max-w-md">
              {error
                ? `A data refresh failed; showing the last successful snapshot${lastUpdated ? ` from ${new Date(lastUpdated).toLocaleTimeString()}` : ""}.`
                : "No live simulation snapshot is available. The network geometry is still shown."}
            </div>
          )}
        </div>
      </Panel>

      <div className="space-y-4">
        <EmergencyCommandPanel
          vehicle={activeEmergency}
          snapshot={activeEmergencySnapshot}
          decision={latestEmergencyDecision}
        />

        <Panel
          title="Live vehicles"
          subtitle={`${cityState ? `SUMO / TraCI · sim t=${num(cityState.timestamp_s, 0)} s` : "Waiting for a SUMO snapshot"} · ${cityState?.simulation_running ? "running" : "stopped"}${refreshing ? " · refreshing" : ""}`}
          actions={
            <StatusPill tone={liveVehicles.length ? "info" : "neutral"}>
              {liveVehicles.length}
            </StatusPill>
          }
        >
          {selectedVehicleId ? (() => {
            const vehicle = liveVehicles.find((item) => item.vehicle_id === selectedVehicleId);
            return vehicle ? (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Vehicle ID</dt>
                  <dd className="mt-0.5 break-all font-mono font-semibold text-slate-800">{vehicle.vehicle_id}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Type</dt>
                  <dd className="mt-0.5 text-slate-800">{vehicle.vehicle_type ?? vehicle.vehicle_class ?? EMPTY}</dd>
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
              {cityState?.simulation_running
                ? "Select a vehicle on the map to inspect its live SUMO data."
                : "Simulation is stopped; retained snapshots are hidden so the live count stays accurate."}
            </p>
          )}
        </Panel>

        <Panel title="Map data sources" subtitle="No coordinates are fabricated">
          <ul className="space-y-2 text-[11px] leading-relaxed text-slate-500">
            <li className="flex gap-2">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden />

            <span>Junction polygons, individual lane shapes, lane widths, and curved internal connectors are exported from the real SUMO network
              <span className="font-mono text-slate-500">grid3x3.net.xml</span> by
              <span className="font-mono text-slate-500"> simulation/orchestrator/export_frontend_network.py</span>.</span>

          </li>
            <li className="flex gap-2">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden />

            <span>Road colours use actual edge-level TrafficMind congestion reports; measured edge density and occupancy are available on hover. Junction colours use <span className="font-mono">city-state.traffic.junction_levels</span>.</span>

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
            <StatusPill tone={activeEmergencies.length ? "bad" : "neutral"} dot>
              {activeEmergencies.length} active
            </StatusPill>
          }
        >
          {activeEmergencies.length === 0 ? (
            <p className="text-xs text-slate-500">
              No active emergency vehicles{loading ? " (loading…)" : cityState?.simulation_running ? "" : " (simulation stopped)"}.
              {error ? ` ${error.message}` : ""}
            </p>
          ) : (
            <ul className="space-y-2">
              {activeEmergencies.map((vehicle) => (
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
                  <p className="mt-1 text-[10px] text-slate-600">
                    Next priority intersection: <span className="font-mono">{vehicle.upcoming_tls?.[0] ?? vehicle.current_tls ?? vehicle.tls_id ?? "not reported"}</span>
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