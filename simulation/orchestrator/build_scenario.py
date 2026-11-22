"""Build the shared Traffora-AI demo scenario from the EXISTING TrafficMind network.

All three agents must act in ONE simulation, so one network is needed. TrafficMind's 3x3 signalised grid
is used because its trained models are valid only there. Nothing is hardcoded: every edge, junction,
coordinate and the ambulance trip are read from the network and the TrafficMind route file.

Writes (into ``simulation/orchestrator/scenarios``):
  orchestrator.add.xml          vTypes (ambulance, parker), five ParkSense parking areas, hospital POI
  orchestrator.rou.xml          the ambulance trip and the vehicles that really park (SUMO ``<stop parkingArea>``)
  zones.json                    ParkSense zone file with the real lane ids / coordinates of those areas
  orchestrator_<profile>.sumocfg  network + TrafficMind demand profile + the files above

Needs only the Python standard library (no SUMO). Usage, from the repository root::

    python simulation/orchestrator/build_scenario.py
    python simulation/orchestrator/build_scenario.py --ambulance-depart 1500 --seed 42
"""

from __future__ import annotations

import argparse
import json
import random
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Tuple

HERE = Path(__file__).resolve().parent
OUT = HERE / "scenarios"
TM_DIR = HERE.parent / "traffic_mind"
NET = TM_DIR / "sample_network" / "grid3x3.net.xml"

ZONE_SPECS = [  # same names and capacities as ParkSense's own sample city; fill = cars that really park
    ("PA_A", "Hospital Annex Parking", 6, 5),
    ("PA_B", "City Mall Parking", 12, 11),
    ("PA_C", "Market Parking", 8, 3),
    ("PA_D", "Railway Station Parking", 15, 4),
    ("PA_E", "Stadium Parking", 10, 2),
]
SPOT_M = 7.0
PARK_START_M = 20.0


def read_network(path: Path):
    root = ET.parse(path).getroot()
    junctions = {j.get("id"): (float(j.get("x")), float(j.get("y")), j.get("type"))
                 for j in root.findall("junction") if not j.get("id").startswith(":")}
    edges: Dict[str, dict] = {}
    for e in root.findall("edge"):
        if e.get("id").startswith(":") or e.get("function") == "internal":
            continue
        lane = e.findall("lane")[0]
        pts = [tuple(map(float, p.split(","))) for p in lane.get("shape").split()]
        edges[e.get("id")] = {"from": e.get("from"), "to": e.get("to"), "length": float(lane.get("length")),
                              "lane": lane.get("id"), "mid": ((pts[0][0] + pts[-1][0]) / 2, (pts[0][1] + pts[-1][1]) / 2)}
    return junctions, edges


def busiest_flow(rou: Path) -> Tuple[str, str]:
    """Origin and destination edge of the highest-probability flow of the demand profile."""
    flows = ET.parse(rou).getroot().findall("flow")
    best = max(flows, key=lambda f: float(f.get("probability", 0)))
    return best.get("from"), best.get("to")


def d2(a, b) -> float:
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2


def choose_zone_edges(junctions, edges, hospital_xy) -> List[str]:
    signalised = [j for j, v in junctions.items() if v[2] == "traffic_light"]
    interior = sorted(e for e, v in edges.items() if v["from"] in signalised and v["to"] in signalised)
    centre = min(signalised, key=lambda j: sum(d2(junctions[j][:2], junctions[k][:2]) for k in signalised))
    first = min(interior, key=lambda e: (d2(edges[e]["mid"], hospital_xy), e))
    into_centre = [e for e in interior if edges[e]["to"] == centre and e != first]
    chosen = [first, sorted(into_centre, key=lambda e: (-d2(edges[e]["mid"], edges[first]["mid"]), e))[0]]
    while len(chosen) < len(ZONE_SPECS):   # farthest-point sampling keeps the zones spread out
        rest = [e for e in interior if e not in chosen]
        chosen.append(max(rest, key=lambda e: (min(d2(edges[e]["mid"], edges[c]["mid"]) for c in chosen), e)))
    return chosen


def build(profile: str, profiles: List[str], ambulance_depart: int, seed: int, end: int) -> None:
    junctions, edges = read_network(NET)
    rou = TM_DIR / "scenarios" / f"{profile}.rou.xml"
    origin, dest = busiest_flow(rou)
    hospital_xy = junctions[edges[dest]["to"]][:2]
    zone_edges = choose_zone_edges(junctions, edges, hospital_xy)
    rng = random.Random(seed)
    entries = sorted(e for e, v in edges.items() if junctions[v["from"]][2] == "dead_end")

    OUT.mkdir(parents=True, exist_ok=True)
    add = ET.Element("additional")
    ET.SubElement(add, "vType", id="ambulance", vClass="emergency", accel="3.5", decel="5.0", sigma="0.2",
                  length="6.0", maxSpeed="20.84", speedFactor="1.0", guiShape="emergency", color="255,0,0")
    ET.SubElement(add, "vType", id="parker", vClass="passenger", accel="2.6", decel="4.5", sigma="0.5",
                  length="5.0", maxSpeed="13.89", color="0,120,255")
    zones, routes = [], ET.Element("routes")
    ET.SubElement(routes, "trip", id="amb_1", type="ambulance", depart=str(ambulance_depart),
                  **{"from": origin, "to": dest, "departLane": "best", "departSpeed": "max"})
    n = 0
    for (zid, name, cap, fill), edge in zip(ZONE_SPECS, zone_edges):
        info = edges[edge]
        span = cap * SPOT_M
        if PARK_START_M + span > info["length"] - 10:
            raise SystemExit(f"edge {edge} ({info['length']} m) is too short for {zid} ({cap} spaces)")
        ET.SubElement(add, "parkingArea", id=zid, lane=info["lane"], startPos=f"{PARK_START_M:.1f}",
                      endPos=f"{PARK_START_M + span:.1f}", roadsideCapacity=str(cap), friendlyPos="true")
        zones.append({"zone_id": zid, "name": name, "capacity": cap, "x": round(info["mid"][0], 1),
                      "y": round(info["mid"][1], 1), "lane": info["lane"]})
        for i in range(fill):
            src = rng.choice([e for e in entries if e != edge])
            depart = 60 + int((i + rng.random()) * (840 / max(1, fill)))
            stay = 600 if (zid in ("PA_D", "PA_E") and i == 0) else 3000   # one early leaver: shows EXIT events
            trip = ET.SubElement(routes, "trip", id=f"park_{zid}_{i}", type="parker", depart=str(depart),
                                 **{"from": src, "to": edge, "departLane": "best"})
            ET.SubElement(trip, "stop", parkingArea=zid, duration=str(stay))
            n += 1
    ET.SubElement(add, "poi", id="hospital", type="hospital", color="255,0,0", layer="10",
                  x=f"{hospital_xy[0]:.2f}", y=f"{hospital_xy[1]:.2f}", width="40", height="40")
    # SUMO requires route-file vehicles sorted by departure time
    trips = sorted(routes.findall("trip"), key=lambda t: float(t.get("depart")))
    for t in trips:
        routes.remove(t)
    for t in trips:
        routes.append(t)
    for el in (add, routes):
        ET.indent(el)
    ET.ElementTree(add).write(OUT / "orchestrator.add.xml", encoding="utf-8", xml_declaration=True)
    ET.ElementTree(routes).write(OUT / "orchestrator.rou.xml", encoding="utf-8", xml_declaration=True)
    (OUT / "zones.json").write_text(json.dumps({
        "city": "Traffora-AI shared demo city (TrafficMind 3x3 grid)",
        "destinations": {"hospital": {"name": "City Hospital", "x": round(hospital_xy[0], 1), "y": round(hospital_xy[1], 1)}},
        "zones": zones}, indent=2) + "\n", encoding="utf-8")
    for p in profiles:
        (OUT / f"orchestrator_{p}.sumocfg").write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <input>
    <net-file value="../../traffic_mind/sample_network/grid3x3.net.xml"/>
    <route-files value="../../traffic_mind/scenarios/{p}.rou.xml,orchestrator.rou.xml"/>
    <additional-files value="orchestrator.add.xml"/>
  </input>
  <time>
    <begin value="0"/>
    <end value="{end}"/>
    <step-length value="1"/>
  </time>
  <processing>
    <time-to-teleport value="300"/>
    <waiting-time-memory value="300"/>
  </processing>
</configuration>
""", encoding="utf-8")
    print(f"ambulance amb_1: {origin} -> {dest} departs at {ambulance_depart}s; hospital at {hospital_xy}")
    print(f"parking areas on edges: {dict(zip([z[0] for z in ZONE_SPECS], zone_edges))}; {n} parking vehicles")
    print(f"wrote {OUT}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--profile", default="surge", help="TrafficMind demand profile the ambulance route is derived from")
    ap.add_argument("--profiles", nargs="+", default=["surge", "mixed"], help="profiles to write .sumocfg files for")
    ap.add_argument("--ambulance-depart", type=int, default=1500)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--end", type=int, default=3600)
    a = ap.parse_args()
    build(a.profile, a.profiles, a.ambulance_depart, a.seed, a.end)


if __name__ == "__main__":
    main()
