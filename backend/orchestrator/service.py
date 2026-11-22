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
from .schemas import AgentName, ControlMode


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
                return {"status": "already_running"}
            self._error = None
            self._orch = self._factory()
            self._orch.initialize()
            self._thread = threading.Thread(target=self._run, name="traffora-sim", daemon=True)
            self._thread.start()
            return {"status": "started"}

    def _run(self) -> None:
        try:
            self._orch.start()
        except Exception as exc:  # surfaced through get_status
            self._error = f"{type(exc).__name__}: {exc}"
        finally:
            self._orch.shutdown()

    def stop_simulation(self) -> Dict[str, Any]:
        if self._orch is None:
            return {"status": "not_running"}
        self._orch.stop()
        if self._thread:
            self._thread.join(timeout=30)
        return {"status": "stopped"}

    def _o(self) -> Orchestrator:
        if self._orch is None:
            raise OrchestratorError("The simulation has not been started.")
        return self._orch

    # ---- reads ----------------------------------------------------------------
    def get_status(self) -> Dict[str, Any]:
        if self._orch is None:
            return {"initialized": False, "error": self._error}
        return {**self._orch.get_system_status(), "error": self._error}

    def get_city_state(self) -> Dict[str, Any]:
        return self._o().get_city_state().model_dump(mode="json")

    def get_agent_status(self, agent: Optional[str] = None) -> Any:
        agents = self._o().get_city_state().agents
        if agent is None:
            return {k: v.model_dump(mode="json") for k, v in agents.items()}
        if agent not in agents:
            raise AgentUnavailableError(f"unknown agent {agent!r}")
        return agents[agent].model_dump(mode="json")

    def get_latest_decision(self) -> Optional[Dict[str, Any]]:
        d = self._o().state.latest_decision()
        return d.model_dump(mode="json") if d else None

    def get_decisions(self, limit: int = 50) -> List[Dict[str, Any]]:
        return [d.model_dump(mode="json") for d in self._o().state.decisions(limit)]

    def get_emergency_events(self) -> Dict[str, Any]:
        o = self._o()
        return {"vehicles": [e.model_dump(mode="json") for e in o.state.emergencies()],
                "events": [e.model_dump(mode="json") for e in o.events.history(limit=200)
                           if e.priority.rank == 1]}

    def get_traffic_analytics(self) -> Dict[str, Any]:
        o = self._o()
        traffic = o.get_city_state().traffic
        return {"traffic": traffic.model_dump(mode="json") if traffic else None,
                "agent_output": o.agent_outputs.get(AgentName.TRAFFIC_MIND.value)}

    def get_parking_analytics(self) -> Dict[str, Any]:
        o = self._o()
        parking = o.get_city_state().parking
        return {"parking": parking.model_dump(mode="json") if parking else None,
                "agent_output": o.agent_outputs.get(AgentName.PARK_SENSE.value)}

    def get_metrics(self) -> Dict[str, Any]:
        return self._o().metrics.snapshot().model_dump(mode="json")
