import { useMemo } from "react";
import { Marker, Polygon, Polyline, Tooltip } from "react-leaflet";
import L from "leaflet";
import type { NetworkData, SignalSnapshot } from "../lib/types";
import type { ThemeColors } from "../theme/useThemeColors";

type Point = [number, number];
type Congestion = Record<string, string>;

interface Props {
  network: NetworkData;
  showRoads: boolean;
  edgeLevels: Congestion;
  edgeDensity: Record<string, number>;
  edgeOccupancy: Record<string, number>;
  junctionLevels: Congestion;
  vehicleCounts: Record<string, number>;
  signals: Record<string, SignalSnapshot>;
  /** Theme colours (roads, markings, congestion). Changing theme re-colours the existing geometry. */
  colors: ThemeColors;
  /** Colour roads and junctions by TrafficMind's congestion level. Off = plain road surface. */
  showCongestion?: boolean;
  showSignals?: boolean;
}

function laneOffsets(shape: Point[], width: number): [Point[], Point[]] {
  if (shape.length < 2) return [shape, shape];
  const left: Point[] = [];
  const right: Point[] = [];
  const half = width / 2;
  for (let index = 0; index < shape.length; index += 1) {
    const previous = shape[Math.max(0, index - 1)];
    const next = shape[Math.min(shape.length - 1, index + 1)];
    const dx = next[0] - previous[0];
    const dy = next[1] - previous[1];
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const point = shape[index];
    left.push([point[0] + nx * half, point[1] + ny * half]);
    right.push([point[0] - nx * half, point[1] - ny * half]);
  }
  return [left, right];
}

function polygonPositions(shape: Point[], width: number): [number, number][] {
  const [left, right] = laneOffsets(shape, width);
  return [...left, ...right.reverse()].map(([x, y]) => [y, x]);
}

function linePositions(shape: Point[]): [number, number][] {
  return shape.map(([x, y]) => [y, x]);
}

function pointBeforeEnd(shape: Point[], distance: number): Point | null {
  if (shape.length < 2) return null;
  let remaining = distance;
  for (let index = shape.length - 1; index > 0; index -= 1) {
    const end = shape[index];
    const start = shape[index - 1];
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (length >= remaining) {
      const ratio = remaining / (length || 1);
      return [end[0] + (start[0] - end[0]) * ratio, end[1] + (start[1] - end[1]) * ratio];
    }
    remaining -= length;
  }
  return shape[0];
}

function lightColor(code: string): "red" | "amber" | "green" {
  if (code === "G" || code === "g") return "green";
  if (code === "y" || code === "Y") return "amber";
  return "red";
}

function signalIcon(color: "red" | "amber" | "green") {
  const shades = {
    red: color === "red" ? "#F87171" : "#49333A",
    amber: color === "amber" ? "#FBBF24" : "#494338",
    green: color === "green" ? "#4ADE80" : "#33463D",
  };
  return L.divIcon({
    className: "sumo-signal-icon",
    html: `<div style="width:12px;padding:3px 2px;border-radius:6px;background:#1F2937;border:1px solid #fff;box-shadow:0 1px 3px #0f172a88;display:flex;flex-direction:column;align-items:center;gap:2px"><i style="width:5px;height:5px;border-radius:50%;background:${shades.red}"></i><i style="width:5px;height:5px;border-radius:50%;background:${shades.amber}"></i><i style="width:5px;height:5px;border-radius:50%;background:${shades.green}"></i></div>`,
    iconSize: [12, 27],
    iconAnchor: [6, 13],
  });
}

export function RoadNetworkLayer({
  network,
  showRoads,
  colors,
  showCongestion = true,
  showSignals = true,
  edgeLevels,
  edgeDensity,
  edgeOccupancy,
  junctionLevels,
  vehicleCounts,
  signals,
}: Props) {
  const lanes = useMemo(() => network.lanes ?? [], [network.lanes]);
  const connections = useMemo(() => network.connections ?? [], [network.connections]);
  const laneByEdge = useMemo(() => {
    const result = new Map<string, (typeof lanes)[number][]>();
    for (const lane of lanes) {
      if (lane.internal) continue;
      const edgeLanes = result.get(lane.edge_id) ?? [];
      edgeLanes.push(lane);
      result.set(lane.edge_id, edgeLanes);
    }
    return result;
  }, [lanes]);

  const signalHeads = useMemo(() => {
    const edgeShapes = network.edges;
    const heads: {
      key: string;
      tlsId: string;
      approach: string;
      position: [number, number];
      icon: L.DivIcon;
      raw: string;
    }[] = [];

    for (const [tlsId, links] of Object.entries(network.tlsLinks ?? {})) {
      const snapshot = signals[tlsId];
      const state = snapshot?.state;
      if (!snapshot || !state) continue;
      const byApproach = new Map<string, typeof links>();
      for (const link of links) {
        const group = byApproach.get(link.approach) ?? [];
        group.push(link);
        byApproach.set(link.approach, group);
      }
      for (const [approach, approachLinks] of byApproach) {
        const firstLink = approachLinks[0];
        const shape = edgeShapes[firstLink.from_edge];
        const point = pointBeforeEnd(shape ?? [], 7);
        if (!point) continue;
        const codes = approachLinks
          .map((link) => state[link.index])
          .filter((code): code is string => code !== undefined);
        const colors = codes.map(lightColor);
        const color = colors.includes("green")
          ? "green"
          : colors.includes("amber")
            ? "amber"
            : "red";
        heads.push({
          key: `${tlsId}-${approach}`,
          tlsId,
          approach,
          position: [point[1], point[0]],
          icon: signalIcon(color),
          raw: codes.join(" · "),
        });
      }
    }
    return heads;
  }, [network.edges, network.tlsLinks, signals]);

  const LEVEL_COLOR: Record<string, string> = { LOW: colors.ok, MEDIUM: colors.warn, HIGH: colors.bad };
  const levelOf = (value: string | undefined) => (showCongestion && value ? LEVEL_COLOR[value.toUpperCase()] : undefined);

  return (
    <>
      {showRoads && lanes.filter((lane) => !lane.internal && lane.shape.length > 1).map((lane) => {
        const congestion = edgeLevels[lane.edge_id];
        const color = levelOf(congestion) ?? colors.mapRoad;
        return (
          <Polygon
            key={`lane-${lane.id}`}
            positions={polygonPositions(lane.shape, lane.width_m)}
            pathOptions={{
              color: colors.mapRoadEdge,
              weight: 0.7,
              fillColor: color,
              fillOpacity: showCongestion && congestion ? 0.92 : 0.96,
              lineJoin: "round",
            }}
          >
            <Tooltip sticky>
              {lane.edge_id} · lane {lane.index + 1} · {vehicleCounts[lane.edge_id] ?? 0} vehicles
              {congestion ? ` · ${congestion} congestion` : ""}
              {edgeDensity[lane.edge_id] != null
                ? ` · ${edgeDensity[lane.edge_id].toFixed(1)} vehicles/km`
                : ""}
              {edgeOccupancy[lane.edge_id] != null
                ? ` · ${edgeOccupancy[lane.edge_id].toFixed(0)}% occupancy`
                : ""}
            </Tooltip>
          </Polygon>
        );
      })}

      {showRoads && network.junctions.filter((junction) => junction.shape && junction.shape.length >= 3).map((junction) => {
        const level = junctionLevels[junction.id];
        return (
          <Polygon
            key={`junction-${junction.id}`}
            positions={linePositions(junction.shape!)}
            pathOptions={{
              color: colors.mapRoadEdge,
              weight: 1,
              fillColor: levelOf(level) ?? colors.mapJunction,
              fillOpacity: showCongestion && level ? 0.88 : 0.98,
              lineJoin: "round",
            }}
          >
            <Tooltip>{junction.id}{level ? ` · ${level} congestion` : ""}</Tooltip>
          </Polygon>
        );
      })}

      {showRoads && connections.filter((connection) => connection.shape.length > 1).map((connection) => (
        <Polygon
          key={`connector-${connection.id}`}
          positions={polygonPositions(connection.shape, connection.width_m)}
          pathOptions={{
            color: colors.mapRoadEdge,
            weight: 0.5,
            fillColor: colors.mapConnector,
            fillOpacity: 0.98,
            lineJoin: "round",
          }}
        />
      ))}

      {showRoads && Array.from(laneByEdge.entries()).flatMap(([edgeId, edgeLanes]) => {
        const ordered = [...edgeLanes].sort((a, b) => a.index - b.index);
        const markings = ordered.flatMap((lane, index) => {
          const [left, right] = laneOffsets(lane.shape, lane.width_m);
          const lastLane = index === ordered.length - 1;
          return [
            ...(index === 0 ? [{ key: "outer-right", shape: right, outer: true }] : []),
            { key: `left-${lane.index}`, shape: left, outer: lastLane },
          ];
        });
        return markings.map((marking) => (
          <Polyline
            key={`lane-mark-${edgeId}-${marking.key}`}
            positions={linePositions(marking.shape)}
            pathOptions={{
              color: colors.mapMarking,
              weight: marking.outer ? 1 : 0.6,
              opacity: marking.outer ? 0.85 : 0.7,
              dashArray: marking.outer ? undefined : "5 8",
            }}
          />
        ));
      })}

      {showSignals && signalHeads.map((head) => (
        <Marker key={head.key} position={head.position} icon={head.icon} interactive>
          <Tooltip direction="top" offset={[0, -8]}>
            {head.tlsId} · {head.approach} approach · SUMO links: {head.raw || "not reported"}
          </Tooltip>
        </Marker>
      ))}
    </>
  );
}