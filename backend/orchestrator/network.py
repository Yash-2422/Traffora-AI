"""Road-network topology for the dashboard map, read from the scenario's SUMO net file (stdlib only).

Coordinates are SUMO's own planar metres, NOT latitude/longitude. A frontend must draw them on a schematic canvas.
"""
from __future__ import annotations

import json
import heapq
import math
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional


def _shape(text: Optional[str]) -> List[List[float]]:
    pts = []
    for pair in (text or "").split():
        x, y = pair.split(",")[:2]
        pts.append([float(x), float(y)])
    return pts


def load_network(net_file: Path, zones_file: Optional[Path] = None) -> Dict[str, Any]:
    root = ET.parse(net_file).getroot()
    junctions = [{"id": j.get("id"), "x": float(j.get("x")), "y": float(j.get("y")), "type": j.get("type"),
                  "shape": _shape(j.get("shape")), "traffic_light": j.get("type") == "traffic_light"}
                 for j in root.findall("junction") if not (j.get("id") or "").startswith(":") and j.get("type") != "internal"]
    edges = []
    lane_geometry = []
    lane_by_id: Dict[str, Dict[str, Any]] = {}
    for e in root.findall("edge"):
        lanes = e.findall("lane")
        internal = e.get("function") == "internal"
        for lane in lanes:
            item = {
                "id": lane.get("id"),
                "edge_id": e.get("id"),
                "index": int(lane.get("index", "0")),
                "width_m": float(lane.get("width", "3.2")),
                "length_m": float(lane.get("length")) if lane.get("length") else None,
                "speed_mps": float(lane.get("speed")) if lane.get("speed") else None,
                "shape": _shape(lane.get("shape")),
                "internal": internal,
            }
            lane_geometry.append(item)
            if item["id"]:
                lane_by_id[item["id"]] = item
        if internal:
            continue
        shape = _shape(lanes[0].get("shape")) if lanes else []
        edges.append({"id": e.get("id"), "from": e.get("from"), "to": e.get("to"), "lanes": len(lanes),
                      "length_m": float(lanes[0].get("length")) if lanes else None,
                      "speed_mps": float(lanes[0].get("speed")) if lanes else None, "shape": shape})
    connections = []
    for connection in root.findall("connection"):
        via = connection.get("via")
        lane = lane_by_id.get(via or "")
        if not lane:
            continue
        connections.append({
            "id": f"{connection.get('from')}:{connection.get('fromLane', '0')}>{connection.get('to')}:{connection.get('toLane', '0')}",
            "from_edge": connection.get("from"),
            "to_edge": connection.get("to"),
            "from_lane": int(connection.get("fromLane", "0")),
            "to_lane": int(connection.get("toLane", "0")),
            "via_lane": via,
            "shape": lane["shape"],
            "width_m": lane["width_m"],
            "tls_id": connection.get("tl"),
            "link_index": int(connection.get("linkIndex")) if connection.get("linkIndex") is not None else None,
            "direction": connection.get("dir"),
        })
    # signal link -> approach side, so a dashboard can map the live state string to N/E/S/W without guessing
    jpos = {j["id"]: (j["x"], j["y"]) for j in junctions}
    eshape = {e["id"]: e["shape"] for e in edges}
    ejunc = {e["id"]: e["to"] for e in edges}
    tls_links: Dict[str, List[Dict[str, Any]]] = {}
    for c in root.findall("connection"):
        tl, idx, frm = c.get("tl"), c.get("linkIndex"), c.get("from")
        if tl is None or idx is None or frm not in eshape or not eshape[frm]:
            continue
        jx, jy = jpos.get(ejunc.get(frm), (None, None))
        if jx is None or len(eshape[frm]) < 2:
            continue
        px, py = eshape[frm][-2]
        dx, dy = px - jx, py - jy                       # vector from the junction back along the approach
        side = ("N" if dy > 0 else "S") if abs(dy) >= abs(dx) else ("E" if dx > 0 else "W")
        tls_links.setdefault(tl, []).append({"index": int(idx), "from_edge": frm, "to_edge": c.get("to"), "approach": side})
    for v in tls_links.values():
        v.sort(key=lambda r: r["index"])
    xs = [j["x"] for j in junctions] or [0.0]
    ys = [j["y"] for j in junctions] or [0.0]
    out: Dict[str, Any] = {"coordinate_system": "sumo_planar_metres (not latitude/longitude)",
                           "bounds": {"min_x": min(xs), "max_x": max(xs), "min_y": min(ys), "max_y": max(ys)},
                           "junctions": junctions, "edges": edges, "lane_geometry": lane_geometry,
                           "connections": connections, "tls_links": tls_links,
                           "parking_zones": [], "destination": None}
    if zones_file and Path(zones_file).exists():
        z = json.loads(Path(zones_file).read_text(encoding="utf-8"))
        zones = z.get("zones", z) if isinstance(z, dict) else z
        out["parking_zones"] = zones if isinstance(zones, list) else [{"id": k, **v} for k, v in zones.items()]
        out["destination"] = z.get("destinations", {}) if isinstance(z, dict) else None
    return out


def load_network_from_sumocfg(sumocfg: Path, zones_file: Optional[Path] = None) -> Dict[str, Any]:
    """Load the real network referenced by a scenario config and its parking-zone metadata."""
    sumocfg = Path(sumocfg)
    root = ET.parse(sumocfg).getroot()
    net = root.find(".//net-file")
    if net is None or not net.get("value"):
        raise ValueError(f"no net-file in {sumocfg}")
    return load_network((sumocfg.parent / net.get("value")).resolve(), zones_file)


def parking_route_data(
    network: Mapping[str, Any], origin_junction: str, traffic_levels: Optional[Mapping[str, str]] = None,
) -> Dict[str, Dict[str, Any]]:
    """Route from an actual network junction to each parking-area edge using SUMO geometry."""
    junctions = {item["id"]: item for item in network.get("junctions", [])}
    if origin_junction not in junctions:
        raise ValueError(f"unknown origin junction {origin_junction!r}")

    edges = {item["id"]: item for item in network.get("edges", []) if item.get("id")}
    adjacency: Dict[str, List[str]] = {}
    for connection in network.get("connections", []):
        source, target = connection.get("from_edge"), connection.get("to_edge")
        if source in edges and target in edges:
            adjacency.setdefault(source, []).append(target)

    distances: Dict[str, float] = {}
    previous: Dict[str, str] = {}
    pending = []
    for edge in edges.values():
        if edge.get("from") != origin_junction:
            continue
        length = edge.get("length_m")
        if length is None:
            length = _polyline_length(edge.get("shape", []))
        if length is None or length < 0:
            continue
        distances[edge["id"]] = float(length)
        heapq.heappush(pending, (float(length), edge["id"]))
    while pending:
        distance, edge_id = heapq.heappop(pending)
        if distance != distances.get(edge_id):
            continue
        for next_id in adjacency.get(edge_id, []):
            next_edge = edges[next_id]
            length = next_edge.get("length_m")
            if length is None:
                length = _polyline_length(next_edge.get("shape", []))
            if length is None or length < 0:
                continue
            candidate = distance + float(length)
            if candidate < distances.get(next_id, math.inf):
                distances[next_id] = candidate
                previous[next_id] = edge_id
                heapq.heappush(pending, (candidate, next_id))

    traffic_levels = traffic_levels or {}
    out: Dict[str, Dict[str, Any]] = {}
    for zone in network.get("parking_zones", []):
        lane = zone.get("lane")
        zone_edge_id = lane.rsplit("_", 1)[0] if lane else None
        zone_edge = edges.get(zone_edge_id) if zone_edge_id else None
        if not zone_edge or zone_edge_id not in distances:
            continue

        edge_path = [zone_edge_id]
        while edge_path[0] in previous:
            edge_path.insert(0, previous[edge_path[0]])
        edge_length = zone_edge.get("length_m")
        if edge_length is None:
            edge_length = _polyline_length(zone_edge.get("shape", [])) or 0.0
        partial = _distance_along_edge(
            zone_edge.get("shape", []), float(zone["x"]), float(zone["y"]),
            float(edge_length))
        route_distance = distances[zone_edge_id] - float(edge_length) + partial
        observed = [
            str(traffic_levels[edge_id]).upper()
            for edge_id in edge_path
            if str(traffic_levels.get(edge_id, "")).upper() in ("LOW", "MEDIUM", "HIGH")
        ]
        severity = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}
        coverage = len(observed) / len(edge_path) if edge_path else 0.0
        route_level = max(observed, key=lambda level: severity[level]) if observed else None
        traffic_score = (
            sum({"LOW": 1.0, "MEDIUM": 0.5, "HIGH": 0.0}[level] for level in observed) / len(observed)
            if observed else None
        )
        out[zone["zone_id"]] = {
            "route_edges": edge_path,
            "route_distance_m": round(route_distance, 1),
            "route_congestion_level": route_level,
            "route_traffic_coverage_pct": round(coverage * 100, 1) if observed else None,
            "traffic_score": traffic_score,
        }
    return out


def _polyline_length(shape: List[List[float]]) -> Optional[float]:
    if len(shape) < 2:
        return None
    return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(shape, shape[1:]))


def _distance_along_edge(
    shape: List[List[float]], x: float, y: float, edge_length_m: float,
) -> float:
    if len(shape) < 2:
        return math.hypot(x - shape[0][0], y - shape[0][1]) if shape else 0.0

    lengths = [_segment_length(a, b) for a, b in zip(shape, shape[1:])]
    total = sum(lengths)
    if total == 0:
        return 0.0
    best_distance = math.inf
    best_along = 0.0
    prefix = 0.0
    for (ax, ay), (bx, by), segment_length in zip(shape, shape[1:], lengths):
        dx, dy = bx - ax, by - ay
        denominator = dx * dx + dy * dy
        fraction = 0.0 if denominator == 0 else max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / denominator))
        px, py = ax + fraction * dx, ay + fraction * dy
        distance = math.hypot(x - px, y - py)
        if distance < best_distance:
            best_distance = distance
            best_along = prefix + fraction * segment_length
        prefix += segment_length
    return edge_length_m * best_along / total


def _segment_length(a: List[float], b: List[float]) -> float:
    return math.hypot(b[0] - a[0], b[1] - a[1])