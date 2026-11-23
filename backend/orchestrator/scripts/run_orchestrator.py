"""Run the Central Orchestrator on the shared SUMO scenario.

From the repository root::

    python -m backend.orchestrator.scripts.run_orchestrator --until 2400            # demo, all three agents
    python -m backend.orchestrator.scripts.run_orchestrator --mode trafficmind      # TrafficMind only
    python -m backend.orchestrator.scripts.run_orchestrator --mode fixed            # no agent acts
    python -m backend.orchestrator.scripts.run_orchestrator --compare --until 2400  # all three, same conditions

Everything printed comes from the live run (agent outputs, validator verdicts, SUMO measurements).
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.orchestrator.config import RESULTS_DIR, OrchestratorConfig
from backend.orchestrator.orchestrator import Orchestrator
from backend.orchestrator.schemas import ControlMode, DecisionStatus

MODES = {"full": ControlMode.FULL, "trafficmind": ControlMode.TRAFFIC_MIND_ONLY, "fixed": ControlMode.FIXED_TIME}
METRIC_ROWS = [
    ("avg_vehicle_waiting_time_s", "Avg vehicle waiting time (s)"),
    ("avg_queue_length_m", "Avg queue length (m)"),
    ("avg_travel_time_s", "Avg travel time, background (s)"),
    ("emergency_travel_time_s", "Emergency vehicle travel time (s)"),
    ("emergency_priority_response_time_s", "Emergency priority response (s)"),
    ("parking_occupancy_pct", "Parking occupancy (%)"),
    ("decisions_accepted", "Decisions accepted"),
    ("decisions_rejected", "Decisions rejected"),
    ("orchestrator_latency_ms_avg", "Orchestrator latency avg (ms)"),
]


def build_config(args: argparse.Namespace) -> OrchestratorConfig:
    cfg = OrchestratorConfig.from_env()
    cfg.simulation.scenario = args.scenario
    cfg.simulation.seed = args.seed
    cfg.simulation.end_time_s = args.until
    cfg.simulation.gui = args.gui
    return cfg


def run_once(cfg: OrchestratorConfig, mode: ControlMode, narrate: bool) -> Dict[str, Any]:
    orch = Orchestrator(cfg, mode)
    timeline: List[str] = []
    try:
        status = orch.initialize()
        if narrate:
            avail = {k: v["health"] for k, v in status["agents"].items()}
            print(f"[t=0] mode={mode.value} agents={avail or 'none (fixed-time)'}")
        while True:
            res = orch.run_step()
            for ev in res.events:
                if ev.priority.rank <= 1 or ev.event_type.value.startswith(("PARKING_DEMAND", "TRAFFIC_CONG")):
                    line = f"[t={res.sim_time_s:.0f}] event {ev.event_type.value} ({ev.source_agent.value}) {_brief(ev.payload)}"
                    timeline.append(line)
                    narrate and print(line)
            d = res.decision
            if d is not None and (d.conflicts or any(a.status in (DecisionStatus.APPLIED, DecisionStatus.REJECTED)
                                                     for a in d.signal_actions) or d.parking_recommendations):
                line = (f"[t={res.sim_time_s:.0f}] decision {d.governing_rule}: "
                        + "; ".join(d.reasons[-3:]) + f" | actions={d.counts} conflicts={len(d.conflicts)}")
                timeline.append(line)
                narrate and print(line)
            if res.errors and narrate and int(res.sim_time_s) % 60 == 0:
                print(f"[t={res.sim_time_s:.0f}] agent issue: {res.errors[0]}")
            if res.finished:
                break
        result = {"mode": mode.value, "metrics": orch.metrics.snapshot().model_dump(mode="json"),
                  "agents": orch.get_system_status()["agents"], "end_reason": orch.coordinator.end_reason,
                  "green_audit": orch.green_audit.summary(orch.config.safety.max_green_s,
                                                          orch.config.safety.emergency_max_green_s),
                  "timeline": timeline}
    finally:
        orch.shutdown()
    return result


def _brief(payload: Dict[str, Any]) -> str:
    keys = ("vehicle_id", "tls_id", "entity_id", "zone_id", "level", "state", "eta_s", "occupancy_pct", "message")
    return " ".join(f"{k}={payload[k]}" for k in keys if payload.get(k) is not None)


def print_metrics(result: Dict[str, Any]) -> None:
    m = result["metrics"]
    print(f"\nMetrics at t={m['sim_time_s']:.0f}s (mode {result['mode']}, ended: {result['end_reason']})")
    for key, label in METRIC_ROWS:
        print(f"  {label:<40}{m[key] if m[key] is not None else 'not measured'}")
    print(f"  {'Agent availability (%)':<40}{m['agent_availability_pct']}")
    ga = result.get("green_audit")
    if ga:
        print(f"  Green audit (measured from SUMO): {ga['greens_measured']} greens, max normal "
              f"{ga['max_green_normal_s']} s, max under emergency {ga['max_green_emergency_s']} s, "
              f"over normal cap: {len(ga['over_normal_cap'])}, over emergency cap: {len(ga['over_emergency_cap'])}")
        for r in ga["over_emergency_cap"] + ga["over_normal_cap"]:
            print(f"    OVER CAP: {r}")


def print_comparison(results: Dict[str, Dict[str, Any]]) -> None:
    """Side-by-side table. The change column is computed from the measured numbers, never assumed."""
    names = list(results)
    print(f"\n{'metric':<40}" + "".join(f"{n:>16}" for n in names) + f"{'full vs fixed':>16}")
    for key, label in METRIC_ROWS:
        vals = [results[n]["metrics"][key] for n in names]
        cells = "".join(f"{'-' if v is None else round(v, 2):>16}" for v in vals)
        change = "-"
        if "fixed_time" in results and "full" in results:
            a, b = results["fixed_time"]["metrics"][key], results["full"]["metrics"][key]
            if a not in (None, 0) and b is not None and key.startswith(("avg_", "emergency_")):
                change = f"{100.0 * (b - a) / a:+.1f}%"
        print(f"{label:<40}{cells}{change:>16}")
    print("\nSingle run per mode with one seed: treat differences as indicative, not as a general improvement figure.")


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--mode", choices=list(MODES), default="full")
    ap.add_argument("--compare", action="store_true", help="run fixed, trafficmind and full on identical conditions")
    ap.add_argument("--scenario", default="surge", help="orchestrator_<scenario>.sumocfg (surge or mixed)")
    ap.add_argument("--until", type=int, default=2400, help="simulation end time in seconds")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--gui", action="store_true")
    ap.add_argument("--json-out", type=Path, default=None)
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO if args.verbose else logging.WARNING,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    cfg = build_config(args)
    try:
        if args.compare:
            results = {}
            for name in ("fixed", "trafficmind", "full"):
                print(f"--- running {name} ---")
                r = run_once(build_config(args), MODES[name], narrate=False)
                results[r["mode"]] = r
            print_comparison(results)
            payload: Dict[str, Any] = {"settings": {"scenario": args.scenario, "seed": args.seed, "until_s": args.until},
                                       "results": results}
        else:
            result = run_once(cfg, MODES[args.mode], narrate=True)
            print_metrics(result)
            payload = result
    except Exception as exc:  # clear message for the common set-up problems
        print(f"\nERROR: {type(exc).__name__}: {exc}", file=sys.stderr)
        print("Checks: SUMO installed and SUMO_HOME set; 'pip install traci sumolib'; scenario built with "
              "'python simulation/orchestrator/build_scenario.py'.", file=sys.stderr)
        return 1
    out = args.json_out or (RESULTS_DIR / ("comparison.json" if args.compare else f"run_{args.mode}.json"))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"\nResults written to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())