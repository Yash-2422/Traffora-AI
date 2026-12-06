import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CircleMarker, MapContainer, Polyline, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import networkJson from "../../data/network.json";
import type { NetworkData } from "../../lib/types";
import { useAppData } from "../../context/AppDataContext";
import { useThemeColors } from "../../theme/useThemeColors";
import { activeEmergencyVehicles } from "../../lib/derive";
import { isNumber, titleCase } from "../../lib/format";
import { LiveVehicleLayer } from "../LiveVehicleLayer";
import { RoadNetworkLayer } from "../RoadNetworkLayer";
import { MapLegend } from "./MapLegend";
import { MapToolbar } from "./MapToolbar";
import type { MapLayers, MapSelection } from "./layers";

export const network = networkJson as unknown as NetworkData;

/**
 * The SUMO network is a planar coordinate system, not latitude/longitude. Leaflet's CRS.Simple is used with
 * `latLng = [y, x]`, so the geometry is drawn exactly as authored. No geographic projection is invented.
 */
const bounds = L.latLngBounds([network.bounds.minY, network.bounds.minX], [network.bounds.maxY, network.bounds.maxX]);

function FitOnMount({ fitKey }: { fitKey: number }) {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize();
    map.fitBounds(bounds, { padding: [28, 28] });
  }, [map, fitKey]);
  return null;
}

interface LiveMapProps {
  layers: MapLayers;
  selection?: MapSelection;
  onSelect?: (selection: MapSelection) => void;
  /** Edge ids drawn as a highlighted route (e.g. a parking route from the Driver Assistant). */
  highlightEdges?: string[];
  highlightZoneId?: string | null;
  height?: string;
  className?: string;
  toolbar?: boolean;
  legend?: boolean;
  /** Extra controls rendered over the map (layer panel, "open full map" link ...). */
  overlay?: ReactNode;
}

/**
 * The one live map used by Overview, City Map, GreenCorridor and the Driver Assistant.
 * Everything drawn comes from network.json (exported from the SUMO net file) and the live /city-state data.
 */
export function LiveMap({
  layers,
  selection = null,
  onSelect,
  highlightEdges = [],
  highlightZoneId = null,
  height = "100%",
  className = "",
  toolbar = true,
  legend = true,
  overlay,
}: LiveMapProps) {
  const { cityState, parking, loading, error, lastUpdated } = useAppData();
  const colors = useThemeColors();
  const [map, setMap] = useState<L.Map | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canFullscreen = typeof document !== "undefined" && Boolean(document.fullscreenEnabled);

  useEffect(() => {
    const onChange = () => {
      setFullscreen(document.fullscreenElement === wrapRef.current);
      window.setTimeout(() => map?.invalidateSize(), 60);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [map]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrapRef.current?.requestFullscreen();
  }, []);

  const running = Boolean(cityState?.simulation_running);
  const traffic = cityState?.traffic ?? null;
  const levels = traffic?.junction_levels ?? {};
  const liveVehicles = useMemo(() => (running ? cityState?.vehicles ?? [] : []), [running, cityState?.vehicles]);
  const emergencies = cityState?.emergency_vehicles ?? [];
  const activeEmergencies = activeEmergencyVehicles(emergencies, running);
  const emergencyIds = useMemo(() => activeEmergencies.map((v) => v.vehicle_id), [activeEmergencies]);
  const zones = parking?.parking?.zones ?? cityState?.parking?.zones ?? [];
  const zoneById = useMemo(() => new Map(zones.map((z) => [z.zone_id, z])), [zones]);

  const roadVehicleCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const vehicle of liveVehicles) if (vehicle.road_id) counts[vehicle.road_id] = (counts[vehicle.road_id] ?? 0) + 1;
    return counts;
  }, [liveVehicles]);

  const toLatLng = (edges: string[]) =>
    edges
      .map((edgeId) => network.edges[edgeId])
      .filter((shape): shape is [number, number][] => Array.isArray(shape))
      .flat()
      .map(([x, y]) => [y, x] as [number, number]);

  const emergencyRoutes = activeEmergencies
    .map((vehicle) => {
      const route = liveVehicles.find((s) => s.vehicle_id === vehicle.vehicle_id)?.route_edges ?? [];
      return { vehicle, route, points: toLatLng(route) };
    })
    .filter((entry) => entry.points.length >= 2);

  const nextIntersections = activeEmergencies.flatMap((vehicle) => {
    const tlsId = vehicle.upcoming_tls?.[0] ?? vehicle.current_tls ?? vehicle.tls_id;
    const junction = tlsId ? network.junctions.find((item) => item.id === tlsId) : undefined;
    return junction
      ? [{ vehicle, junction, label: vehicle.upcoming_tls?.[0] ? "Next upcoming intersection" : vehicle.current_tls ? "Current intersection" : "Target intersection" }]
      : [];
  });

  const highlightPoints = toLatLng(highlightEdges);
  const levelColor = (level: string | undefined) =>
    !layers.congestion || !level ? undefined : level === "HIGH" ? colors.bad : level === "MEDIUM" ? colors.warn : level === "LOW" ? colors.ok : undefined;

  return (
    <div ref={wrapRef} className={`relative overflow-hidden ${className}`} style={{ height: fullscreen ? "100vh" : height, background: colors.mapBg }}>
      <MapContainer
        ref={setMap}
        crs={L.CRS.Simple}
        bounds={bounds}
        minZoom={-3}
        maxZoom={3}
        zoomSnap={0.25}
        zoomControl={false}
        attributionControl={false}
        className="h-full w-full"
        style={{ background: colors.mapBg }}
      >
        <FitOnMount fitKey={fitKey} />

        <RoadNetworkLayer
          network={network}
          showRoads={layers.roads}
          showCongestion={layers.congestion}
          showSignals={layers.signals}
          colors={colors}
          edgeLevels={traffic?.edge_levels ?? {}}
          edgeDensity={traffic?.edge_density_veh_per_km ?? {}}
          edgeOccupancy={traffic?.edge_occupancy_pct ?? {}}
          junctionLevels={levels}
          vehicleCounts={roadVehicleCounts}
          signals={cityState?.signals ?? {}}
        />

        {highlightPoints.length >= 2 && (
          <Polyline positions={highlightPoints} pathOptions={{ color: colors.brand, weight: 6, opacity: 0.9 }}>
            <Tooltip sticky>Selected connected SUMO path ({highlightEdges.length} edges)</Tooltip>
          </Polyline>
        )}

        {/* Emergency layer: GreenCorridor route + the next intersection it is working on */}
        {layers.emergency &&
          emergencyRoutes.map(({ vehicle, route, points }) => (
            <Polyline key={`route-${vehicle.vehicle_id}`} positions={points} pathOptions={{ color: colors.bad, weight: 4, opacity: 0.9, dashArray: "8 6" }}>
              <Tooltip sticky>
                {vehicle.vehicle_id} SUMO route ({route.length} edges)
              </Tooltip>
            </Polyline>
          ))}
        {layers.emergency &&
          nextIntersections.map(({ vehicle, junction, label }) => (
            <CircleMarker
              key={`emergency-next-${vehicle.vehicle_id}-${junction.id}`}
              center={[junction.y, junction.x]}
              radius={12}
              pathOptions={{ color: colors.bad, fillColor: colors.bad, fillOpacity: 0.18, weight: 3, dashArray: "4 3" }}
            >
              <Tooltip direction="top" offset={[0, -8]}>
                {vehicle.vehicle_id} · {label} {junction.id}
                {vehicle.upcoming_eta_s?.[junction.id] != null ? ` · ETA ${vehicle.upcoming_eta_s[junction.id].toFixed(1)} s` : ""}
              </Tooltip>
            </CircleMarker>
          ))}

        {/* Junctions: clickable, coloured by the backend's congestion level when that layer is on */}
        {network.junctions.map((junction) => {
          const level = levels[junction.id];
          const isTls = junction.type === "traffic_light";
          const selected = selection?.type === "junction" && selection.id === junction.id;
          const color = levelColor(level) ?? colors.faint ?? colors.muted;
          return (
            <CircleMarker
              key={junction.id}
              center={[junction.y, junction.x]}
              radius={selected ? 9 : isTls ? 5 : 3.5}
              pathOptions={{
                color: selected ? colors.brand : color,
                fillColor: selected ? colors.brand : color,
                fillOpacity: selected ? 0.35 : level && layers.congestion ? 0.85 : 0.35,
                weight: selected ? 3 : 1.5,
              }}
              eventHandlers={{ click: () => onSelect?.({ type: "junction", id: junction.id }) }}
            >
              <Tooltip direction="top" offset={[0, -6]}>
                <span className="font-mono text-[11px]">{junction.id}</span>
                {isTls ? " · signalised" : ""}
                {level ? ` · ${titleCase(level)} congestion` : " · no congestion data"}
              </Tooltip>
            </CircleMarker>
          );
        })}

        {/* Parking layer: zone coordinates come from the orchestrator's zones.json, occupancy from the API */}
        {layers.parking &&
          network.parkingZones.map((zone) => {
            const live = zoneById.get(zone.zone_id);
            const occupancy = live?.occupancy_pct;
            const selected = selection?.type === "zone" ? selection.id === zone.zone_id : zone.zone_id === highlightZoneId;
            const color = !isNumber(occupancy) ? colors.muted : occupancy >= 90 ? colors.bad : occupancy >= 70 ? colors.warn : colors.brand;
            return (
              <CircleMarker
                key={zone.zone_id}
                center={[zone.y, zone.x]}
                radius={selected ? 14 : 10}
                pathOptions={{ color, fillColor: color, fillOpacity: selected ? 0.55 : 0.25, weight: selected ? 4 : 2 }}
                eventHandlers={{ click: () => onSelect?.({ type: "zone", id: zone.zone_id }) }}
              >
                <Tooltip direction="top" offset={[0, -8]}>
                  {zone.name} · {isNumber(occupancy) ? `${occupancy.toFixed(0)}% occupied` : "no occupancy data"}
                </Tooltip>
              </CircleMarker>
            );
          })}
        {layers.parking &&
          network.destinations.map((destination) => (
            <CircleMarker
              key={destination.id}
              center={[destination.y, destination.x]}
              radius={7}
              pathOptions={{ color: colors.violet, fillColor: colors.violet, fillOpacity: 0.55, weight: 2 }}
            >
              <Tooltip direction="top" offset={[0, -6]}>{destination.name}</Tooltip>
            </CircleMarker>
          ))}

        {/* Vehicles: exact TraCI positions, interpolated only between real snapshots */}
        {layers.vehicles && (
          <LiveVehicleLayer
            vehicles={liveVehicles}
            selectedVehicleId={selection?.type === "vehicle" ? selection.id : null}
            onSelect={(id) => onSelect?.({ type: "vehicle", id })}
            emergencyVehicleIds={layers.emergency ? emergencyIds : []}
            colors={colors}
          />
        )}
      </MapContainer>

      {toolbar && (
        <MapToolbar map={map} onFit={() => setFitKey((k) => k + 1)} fullscreen={fullscreen} onToggleFullscreen={toggleFullscreen} canFullscreen={canFullscreen} />
      )}
      {legend && <MapLegend layers={layers} />}
      {overlay}

      {(error || (!cityState && !loading)) && (
        <div role="status" className="absolute inset-x-3 top-3 z-[400] mx-auto max-w-md rounded-lg border border-warn/40 bg-surface/95 px-3 py-2 text-[11px] text-warn shadow-pop backdrop-blur sm:left-1/2 sm:-translate-x-1/2">
          {error
            ? `A data refresh failed; showing the last successful snapshot${lastUpdated ? ` from ${new Date(lastUpdated).toLocaleTimeString()}` : ""}.`
            : "No live simulation snapshot is available. The network geometry is still shown."}
        </div>
      )}
    </div>
  );
}