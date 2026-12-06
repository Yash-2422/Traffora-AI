import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Marker, Tooltip } from "react-leaflet";
import L from "leaflet";
import type { VehicleSnapshot } from "../lib/types";
import type { ThemeColors } from "../theme/useThemeColors";

type VehicleKind = "car" | "bus" | "truck" | "emergency";

interface Props {
  vehicles: VehicleSnapshot[];
  onSelect: (vehicleId: string) => void;
  selectedVehicleId: string | null;
  emergencyVehicleIds?: string[];
  colors: ThemeColors;
}

function vehicleKind(vehicle: VehicleSnapshot, emergency: boolean): VehicleKind {
  if (emergency || vehicle.is_emergency || vehicle.vehicle_class === "emergency") return "emergency";
  const type = `${vehicle.vehicle_type ?? ""} ${vehicle.vehicle_class ?? ""}`.toLowerCase();
  if (type.includes("bus")) return "bus";
  if (type.includes("truck") || type.includes("trailer") || type.includes("delivery")) return "truck";
  return "car";
}

function vehicleIcon(kind: VehicleKind, selected: boolean, colors: ThemeColors): L.DivIcon {
  const body = kind === "emergency" ? "#FFFFFF" : kind === "bus" ? "#F59E0B" : kind === "truck" ? "#0F766E" : colors.mapVehicle;
  const stroke = selected ? colors.violet : kind === "emergency" ? "#DC2626" : colors.mapVehicleEdge;
  const dimensions = kind === "car" ? [20, 32] : [24, 38];
  const vehicleBody = kind === "truck"
    ? `<rect x="7" y="2" width="18" height="22" rx="3" fill="${body}" stroke="${stroke}" stroke-width="2"/><path d="M7 25h18v7H7z" fill="#CBD5E1" stroke="${stroke}" stroke-width="2"/><path d="M10 5h12v7H10z" fill="#BFDBFE"/>`
    : kind === "bus"
      ? `<rect x="6" y="2" width="20" height="34" rx="5" fill="${body}" stroke="${stroke}" stroke-width="2"/><path d="M10 6h12v6H10zm0 9h12v6H10z" fill="#DBEAFE"/><path d="M10 28h12" stroke="${stroke}" stroke-width="2"/>`
      : `<path d="M8 9q0-6 8-7 8 1 8 7l2 8v9q0 4-4 4H10q-4 0-4-4v-9z" fill="${body}" stroke="${stroke}" stroke-width="2"/><path d="M10 9q0-4 6-4t6 4v5H10z" fill="${kind === "emergency" ? "#FEE2E2" : "#BFDBFE"}"/><path d="M10 22h12" stroke="${stroke}" stroke-width="2"/>`;
  const ambulanceMark = kind === "emergency"
    ? `<path d="M16 17v8m-4-4h8" stroke="#DC2626" stroke-width="3" stroke-linecap="round"/>`
    : "";
  const html = `<svg class="vehicle-glyph" data-angle="0" xmlns="http://www.w3.org/2000/svg" width="${dimensions[0]}" height="${dimensions[1]}" viewBox="0 0 32 40" style="overflow:visible;transform-origin:center;filter:drop-shadow(0 1px 2px #0f172a88)"><path d="M5 11h3M24 11h3M5 27h3M24 27h3" stroke="#111827" stroke-width="3" stroke-linecap="round"/>${vehicleBody}${ambulanceMark}<path d="M12 2h8" stroke="#FDE68A" stroke-width="2" stroke-linecap="round"/></svg>`;
  return L.divIcon({
    className: "traffora-vehicle-icon",
    html,
    iconSize: dimensions as [number, number],
    iconAnchor: [dimensions[0] / 2, dimensions[1] / 2],
  });
}

interface VehicleMarkerProps {
  vehicle: VehicleSnapshot;
  emergency: boolean;
  selected: boolean;
  register: (vehicleId: string, marker: L.Marker | null) => void;
  onSelect: (vehicleId: string) => void;
  colors: ThemeColors;
}

const VehicleMarker = memo(function VehicleMarker({
  vehicle,
  emergency,
  selected,
  register,
  onSelect,
  colors,
}: VehicleMarkerProps) {
  const [initialPosition] = useState<[number, number]>(() => [vehicle.y, vehicle.x]);
  const markerRef = useCallback((marker: L.Marker | null) => {
    register(vehicle.vehicle_id, marker);
  }, [register, vehicle.vehicle_id]);
  const kind = vehicleKind(vehicle, emergency);
  const icon = useMemo(() => vehicleIcon(kind, selected, colors), [kind, selected, colors]);

  return (
    <Marker
      ref={markerRef}
      position={initialPosition}
      icon={icon}
      eventHandlers={{ click: () => onSelect(vehicle.vehicle_id) }}
      keyboard
      title={`Vehicle ${vehicle.vehicle_id}`}
    >
      <Tooltip direction="top" offset={[0, -16]}>
        {vehicle.vehicle_id} · {vehicle.speed_mps.toFixed(1)} m/s
      </Tooltip>
    </Marker>
  );
});

export function LiveVehicleLayer({ vehicles, onSelect, selectedVehicleId, emergencyVehicleIds = [], colors }: Props) {
  const emergencyIds = useMemo(() => new Set(emergencyVehicleIds), [emergencyVehicleIds]);
  const markers = useRef(new Map<string, L.Marker>());
  const angles = useRef(new Map<string, number>());
  const simTimes = useRef(new Map<string, number>());
  const frame = useRef<number | null>(null);
  const register = useCallback((vehicleId: string, marker: L.Marker | null) => {
    if (marker) markers.current.set(vehicleId, marker);
    else {
      markers.current.delete(vehicleId);
      angles.current.delete(vehicleId);
      simTimes.current.delete(vehicleId);
    }
  }, []);

  useEffect(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    const start = performance.now();
    const tracks = vehicles.flatMap((vehicle) => {
      const marker = markers.current.get(vehicle.vehicle_id);
      if (!marker) return [];
      const current = marker.getLatLng();
      const angle = angles.current.get(vehicle.vehicle_id) ?? vehicle.angle_deg;
      const deltaAngle = ((vehicle.angle_deg - angle + 540) % 360) - 180;
      const previousSimTime = simTimes.current.get(vehicle.vehicle_id);
      const simDelta = previousSimTime === undefined ? 1 : Math.max(0, vehicle.sim_time_s - previousSimTime);
      simTimes.current.set(vehicle.vehicle_id, vehicle.sim_time_s);
      return [{
        vehicle,
        marker,
        fromX: current.lng,
        fromY: current.lat,
        fromAngle: angle,
        deltaAngle,
        durationMs: Math.max(100, Math.min(1_500, simDelta * 1_000)),
      }];
    });

    if (tracks.length === 0) return;

    const durationMs = tracks.reduce((max, track) => Math.max(max, track.durationMs), 0);
    const animate = (now: number) => {
      for (const track of tracks) {
        const { vehicle, marker } = track;
        const progress = Math.min(1, (now - start) / track.durationMs);
        const eased = progress * progress * (3 - 2 * progress);
        const x = track.fromX + (vehicle.x - track.fromX) * eased;
        const y = track.fromY + (vehicle.y - track.fromY) * eased;
        const angle = track.fromAngle + track.deltaAngle * eased;
        marker.setLatLng([y, x]);
        const glyph = marker.getElement()?.querySelector<SVGElement>(".vehicle-glyph");
        if (glyph) glyph.style.transform = `rotate(${angle}deg)`;
        angles.current.set(vehicle.vehicle_id, angle);
      }
      if (now - start < durationMs) frame.current = requestAnimationFrame(animate);
      else frame.current = null;
    };

    frame.current = requestAnimationFrame(animate);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [vehicles]);

  return (
    <>
      {vehicles.map((vehicle) => (
        <VehicleMarker
          key={vehicle.vehicle_id}
          vehicle={vehicle}
          emergency={emergencyIds.has(vehicle.vehicle_id)}
          selected={vehicle.vehicle_id === selectedVehicleId}
          register={register}
          onSelect={onSelect}
          colors={colors}
        />
      ))}
    </>
  );
}