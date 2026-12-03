"""FastAPI-ready service layer.

No web framework is imported here. A FastAPI router (added later, when the backend app exists) only has
to call these methods; every return value is a plain JSON-serialisable dict / list.
The simulation runs in a background thread; all reads go through the thread-safe shared state.
"""

from __future__ import annotations

import threading
from typing import Any, Dict, List, Optional

from .config import OrchestratorConfig
from .exceptions import AgentUnavailableError, OrchestratorError
from .orchestrator import Orchestrator
from . import contract
from .schemas import AgentName, ControlMode, EventType


class OrchestratorService:
    def __init__(self, config: Optional[OrchestratorConfig] = None, mode: ControlMode = ControlMode.FULL,
                 orchestrator_factory=None) -> None:
        self.config, self.mode = config or OrchestratorConfig.from_env(), mode
        self._factory = orchestrator_factory or (lambda: Orchestrator(self.config, self.mode))
        self._orch: Optional[Orchestrator] = None
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.Lock()
        self._error: Optional[str] = None

    # ---- simulation control -------------------------------------------------
    def start_simulation(self) -> Dict[str, Any]:
        with self._lock:
            if self._thread and self._thread.is_alive():
                return {"started": True, "running": True, "already_running": True}
            self._error = None
            self._orch = self._factory()
            self._orch.initialize()
            self._thread = threading.Thread(target=self._run, name="traffora-sim", daemon=True)
            self._thread.start()
            o = self._orch
            return {"started": True, "running": True, "ended": False, "label": self.config.simulation.label,
                    "sumocfg": str(self.config.simulation.resolved_sumocfg()), "sim_time_s": o.coordinator.sim_time_s,
                    "traffic_lights": len(o.signal_snapshot) or None, "parking_areas": None,
                    "applied_signal_actions": 0}

    def _run(self) -> None:
        try:
            self._orch.start()
        except Exception as exc:  # surfaced through get_status
            self._error = f"{type(exc).__name__}: {exc}"
        finally:
            self._orch.shutdown()

    def stop_simulation(self) -> Dict[str, Any]:
        if self._orch is None:
            return {"started": False, "running": False}
        self._orch.stop()
        if self._thread:
            self._thread.join(timeout=30)
        return {"started": False, "running": False}

    def step_simulation(self, steps: int = 1) -> Dict[str, Any]:
        """Advance the simulation manually. Only possible while it is not running continuously."""
        with self._lock:
            if self._thread and self._thread.is_alive():
                raise OrchestratorError("The simulation is running continuously; stop it before stepping manually.")
            if self._orch is None or not self._orch._initialized:
                self._error = None
                self._orch = self._factory()
                self._orch.initialize()
            finished, t, produced = False, None, []
            for _ in range(max(1, min(int(steps), 600))):
                res = self._orch.run_step()
                t, finished = res.sim_time_s, res.finished
                if res.decision is not None:
                    produced.append(res.decision)
                if finished:
                    break
            zones = self._zones()
            return {"simulation_time_s": t, "finished": finished,
                    "decisions": [contract.decision(d, zones) for d in produced]}

    def _o(self) -> Orchestrator:
        if self._orch is None:
            raise OrchestratorError("The simulation has not been started.")
        return self._orch

    # ---- reads (dashboard contract, see contract.py) ----------------------------
    def _zones(self) -> Dict[str, Any]:
        city = self._o().get_city_state()
        return {z.zone_id: z for z in city.parking.zones} if city.parking else {}

    def get_status(self) -> Dict[str, Any]:
        if self._orch is None:
            return {"running": False, "initialized": False, "simulation_time_s": 0.0, "config": {}, "agents": [],
                    "pending_events": 0, "decisions": 0, "metrics": None, "error": self._error}
        o = self._o()
        city = o.get_city_state()
        return {"running": bool(self._thread and self._thread.is_alive()) or (o.coordinator.is_running and o._initialized),
                "initialized": o._initialized, "simulation_time_s": city.sim_time_s, "mode": o.mode.value,
                "end_reason": o.coordinator.end_reason, "error": self._error,
                "config": {"scenario": self.config.simulation.scenario, "seed": self.config.simulation.seed,
                           "end_time_s": self.config.simulation.end_time_s},
                "agents": [contract.agent(a) for a in city.agents.values()],
                "pending_events": len(o.events.pending()), "decisions": len(o.state.decisions(10_000)),
                "priorities": contract.PRIORITY_DEFINITIONS, "metrics": self.get_metrics()}

    def get_city_state(self) -> Dict[str, Any]:
        o = self._o()
        return contract.city_state(
            o.get_city_state(), o.state.latest_decision(), dict(o.signal_snapshot), list(o.signal_history))

    def get_agent_status(self, agent: Optional[str] = None) -> Any:
        agents = self._o().get_city_state().agents
        if agent is None:
            return [contract.agent(a) for a in agents.values()]
        if agent not in agents:
            raise AgentUnavailableError(f"unknown agent {agent!r}")
        return contract.agent(agents[agent])

    def get_latest_decision(self) -> Optional[Dict[str, Any]]:
        d = self._o().state.latest_decision()
        return contract.decision(d, self._zones()) if d else None

    def get_decisions(self, limit: int = 50) -> List[Dict[str, Any]]:
        zones = self._zones()
        return [contract.decision(d, zones) for d in reversed(self._o().state.decisions(limit))]   # newest first

    def get_emergency_events(self) -> List[Dict[str, Any]]:
        """Active emergency vehicles first, then recorded P1 events (the dashboard splits them by shape)."""
        o = self._o()
        return ([contract.emergency(e) for e in o.state.emergencies()] +
                [contract.event(e) for e in o.events.history(limit=200) if e.priority.rank == 1])

    def get_traffic_analytics(self) -> Dict[str, Any]:
        o = self._o()
        m = self.get_metrics()
        return {"simulation_time_s": m["simulation_time_s"], "traffic": contract.traffic(o.get_city_state().traffic),
                "average_waiting_time_s": m["average_waiting_time_s"], "average_queue_length": m["average_queue_length_m"],
                "average_travel_time_s": m["average_travel_time_s"], "vehicles_departed": m["vehicles_departed"],
                "vehicles_arrived": m["vehicles_arrived"],
                "congestion_events": len(o.events.history(limit=100_000, event_type=EventType.TRAFFIC_CONGESTION))}

    def get_parking_analytics(
        self, destination_id: Optional[str] = None, origin_junction: Optional[str] = None,
    ) -> Dict[str, Any]:
        o = self._o()
        m = self.get_metrics()
        city = o.get_city_state()
        parking = contract.parking(city.parking)
        if parking is not None and (destination_id is not None or origin_junction is not None):
            adapter = next(
                (item for item in o.registry.adapters() if item.name == AgentName.PARK_SENSE and item.agent is not None),
                None)
            if adapter is None:
                raise AgentUnavailableError("park_sense is unavailable; no recommendation engine is loaded")
            recommendations = adapter.recommendations_for_snapshot(
                city.parking, city.traffic, destination_id, origin_junction)
            zones = {z.zone_id: z for z in city.parking.zones} if city.parking else {}
            parking["recommendations"] = [
                contract.parking_recommendation(recommendation, zones)
                for recommendation in recommendations
            ]
        return {"parking": parking, "occupancy_pct": m["parking_occupancy_pct"],
                "search_time_s": m["parking_search_time_s"]}

    def get_metrics(self) -> Dict[str, Any]:
        o = self._o()
        decisions = o.state.decisions(10_000)
        safety = {"validated_actions": sum(1 for d in decisions for a in d.signal_actions
                                           if a.validation is not None and a.validation.outcome.value == "ACCEPT"),
                  "rejected_actions": sum(1 for d in decisions for a in d.signal_actions if a.status.value == "REJECTED"),
                  "applied_actions": sum(1 for d in decisions for a in d.signal_actions if a.status.value == "APPLIED"),
                  "applied_without_valid_validation": contract.applied_without_valid_validation(decisions),
                  "decisions_counted": len(decisions),
                  "note": "counted over the decisions the orchestrator still retains"}
        audit = o.green_audit.summary(self.config.safety.max_green_s, self.config.safety.emergency_max_green_s)
        return contract.metrics(o.metrics.snapshot(), o.vehicles_departed, safety, audit)

    def get_events(self, limit: int = 100) -> List[Dict[str, Any]]:
        return [contract.event(e) for e in self._o().events.history(limit=max(1, min(limit, 1000)))]

    def get_network(self) -> Dict[str, Any]:
        """Topology of the scenario network for the map (works before the simulation is started)."""
        from .network import load_network_from_sumocfg
        cfg = self.config.simulation.resolved_sumocfg()
        try:
            return load_network_from_sumocfg(cfg, self.config.resolved_zones_file())
        except (OSError, ValueError) as exc:
            raise OrchestratorError(f"could not load network referenced by {cfg}: {exc}") from exc

    def get_signals(self) -> Dict[str, Any]:
        """Live signal state per junction, recorded by the simulation thread (never reads TraCI from the API thread)."""
        o = self._o()
        return {"sim_time_s": o.coordinator.sim_time_s, "signals": list(o.signal_snapshot.values())}