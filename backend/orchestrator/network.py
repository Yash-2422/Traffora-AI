"""Road-network topology for the dashboard map, read from the scenario's SUMO net file (stdlib only).

Coordinates are SUMO's own planar metres, NOT latitude/longitude. A frontend must draw them on a schematic canvas.
"""
from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List, Optional


def _shape(text: Optional[str]) -> List[List[float]]:
    pts = []
    for pair in (text or "").split():
        x, y = pair.split(",")[:2]
        pts.append([float(x), float(y)])
    return pts


def load_network(net_file: Path, zones_file: Optional[Path] = None) -> Dict[str, Any]:
    root = ET.parse(net_file).getroot()
    junctions = [{"id": j.get("id"), "x": float(j.get("x")), "y": float(j.get("y")), "type": j.get("type"),
                  "traffic_light": j.get("type") == "traffic_light"}
                 for j in root.findall("junction") if not (j.get("id") or "").startswith(":") and j.get("type") != "internal"]
    edges = []
    for e in root.findall("edge"):
        if e.get("function") == "internal":
            continue
        lanes = e.findall("lane")
        shape = _shape(lanes[0].get("shape")) if lanes else []
        edges.append({"id": e.get("id"), "from": e.get("from"), "to": e.get("to"), "lanes": len(lanes),
                      "length_m": float(lanes[0].get("length")) if lanes else None,
                      "speed_mps": float(lanes[0].get("speed")) if lanes else None, "shape": shape})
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
                           "junctions": junctions, "edges": edges, "tls_links": tls_links, "parking_zones": [], "destination": None}
    if zones_file and Path(zones_file).exists():
        z = json.loads(Path(zones_file).read_text(encoding="utf-8"))
        zones = z.get("zones", z) if isinstance(z, dict) else z
        out["parking_zones"] = zones if isinstance(zones, list) else [{"id": k, **v} for k, v in zones.items()]
        out["destination"] = z.get("destinations", {}) if isinstance(z, dict) else None
    return out