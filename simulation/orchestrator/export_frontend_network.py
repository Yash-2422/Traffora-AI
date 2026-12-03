"""Export the shared scenario's real network geometry for the dashboard map.

    python simulation/orchestrator/export_frontend_network.py

Writes frontend/src/data/network.json from the SAME net file and zones.json the orchestrator runs on, so the map can
never show a different network than the simulation. Coordinates are SUMO planar metres (not latitude/longitude).
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.orchestrator.service import OrchestratorService  # noqa: E402


def main() -> None:
    svc = OrchestratorService()
    n = svc.get_network()
    b = n["bounds"]
    out = {
        "source": str(svc.config.simulation.resolved_sumocfg().relative_to(ROOT)).replace("\\", "/"),
        "bounds": {"minX": b["min_x"], "maxX": b["max_x"], "minY": b["min_y"], "maxY": b["max_y"]},
        "junctions": [{"id": j["id"], "x": j["x"], "y": j["y"], "type": j["type"], "shape": j["shape"]}
                      for j in n["junctions"]],
        "tlsJunctions": sorted(j["id"] for j in n["junctions"] if j["traffic_light"]),
        "edges": {e["id"]: e["shape"] for e in n["edges"]},
        "edgeLaneCounts": {e["id"]: e["lanes"] for e in n["edges"]},
        "lanes": n["lane_geometry"],
        "connections": n["connections"],
        "edgeEnds": {e["id"]: [e["from"], e["to"]] for e in n["edges"]},
        "tlsLinks": n["tls_links"],
        "parkingZones": [{"zone_id": z["zone_id"], "name": z["name"], "capacity": z["capacity"], "x": z["x"], "y": z["y"],
                          "lane": z.get("lane")} for z in n["parking_zones"]],
        "destinations": [{"id": k, "name": v["name"], "x": v["x"], "y": v["y"]} for k, v in (n["destination"] or {}).items()],
    }
    target = ROOT / "frontend" / "src" / "data" / "network.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(f"wrote {target} ({len(out['junctions'])} junctions, {len(out['edges'])} edges, "
          f"{len(out['tlsJunctions'])} signalised, {len(out['parkingZones'])} parking zones)")


if __name__ == "__main__":
    main()