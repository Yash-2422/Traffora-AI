"""Centralised, thread-safe shared state.

One instance per orchestrator (no module-level globals). Readers always get deep copies, so
nothing outside this class can mutate the live state by accident. Writers are the orchestrator's
``update_*`` calls, one per agent output.
"""

from __future__ import annotations

import threading
from collections import deque
from datetime import datetime, timezone
from typing import Deque, Dict, List, Optional

from .schemas import (
    AgentName,
    AgentStatus,
    CityState,
    EmergencyEvent,
    EmergencyPhase,
    OrchestratorDecision,
    ParkingState,
    TrafficState,
    VehicleSnapshot,
)


class SharedState:
    """Latest traffic, emergency and parking picture plus agent health and recent decisions."""

    def __init__(self, decision_history: int = 500) -> None:
        self._lock = threading.RLock()
        self._sim_time_s = 0.0
        self._running = False
        self._traffic: Optional[TrafficState] = None
        self._parking: Optional[ParkingState] = None
        self._emergencies: Dict[str, EmergencyEvent] = {}
        self._agents: Dict[str, AgentStatus] = {}
        self._locked: List[str] = []
        self._vehicles: List[VehicleSnapshot] = []
        self._decisions: Deque[OrchestratorDecision] = deque(maxlen=decision_history)

    # ----------------------------- writers ----------------------------- #
    def set_simulation(self, sim_time_s: float, running: bool) -> None:
        with self._lock:
            self._sim_time_s = max(0.0, float(sim_time_s))
            self._running = bool(running)

    def update_traffic(self, state: TrafficState) -> None:
        with self._lock:
            self._traffic = state.model_copy(deep=True)

    def update_parking(self, state: ParkingState) -> None:
        with self._lock:
            self._parking = state.model_copy(deep=True)

    def update_emergency(self, emergency: EmergencyEvent) -> None:
        with self._lock:
            self._emergencies[emergency.vehicle_id] = emergency.model_copy(deep=True)

    def remove_emergency(self, vehicle_id: str) -> None:
        with self._lock:
            self._emergencies.pop(vehicle_id, None)

    def update_agent_status(self, status: AgentStatus) -> None:
        with self._lock:
            self._agents[status.agent.value] = status.model_copy(deep=True)

    def set_locked_junctions(self, junctions: List[str]) -> None:
        with self._lock:
            self._locked = list(junctions)

    def update_vehicles(self, vehicles: List[VehicleSnapshot]) -> None:
        with self._lock:
            self._vehicles = [vehicle.model_copy(deep=True) for vehicle in vehicles]

    def record_decision(self, decision: OrchestratorDecision) -> None:
        with self._lock:
            self._decisions.append(decision.model_copy(deep=True))

    def reset(self) -> None:
        with self._lock:
            self._sim_time_s = 0.0
            self._running = False
            self._traffic = None
            self._parking = None
            self._emergencies.clear()
            self._agents.clear()
            self._locked = []
            self._vehicles.clear()
            self._decisions.clear()

    # ----------------------------- readers ----------------------------- #
    def city_state(self) -> CityState:
        with self._lock:
            return CityState(
                timestamp=datetime.now(timezone.utc),
                sim_time_s=self._sim_time_s,
                simulation_running=self._running,
                traffic=self._traffic.model_copy(deep=True) if self._traffic else None,
                emergencies=[e.model_copy(deep=True) for e in self._emergencies.values()],
                parking=self._parking.model_copy(deep=True) if self._parking else None,
                agents={k: v.model_copy(deep=True) for k, v in self._agents.items()},
                locked_junctions=list(self._locked),
                last_decision_id=self._decisions[-1].decision_id if self._decisions else None,
                vehicles=[vehicle.model_copy(deep=True) for vehicle in self._vehicles],
            )

    def agent_status(self, agent: AgentName) -> Optional[AgentStatus]:
        with self._lock:
            st = self._agents.get(agent.value)
            return st.model_copy(deep=True) if st else None

    def latest_decision(self) -> Optional[OrchestratorDecision]:
        with self._lock:
            return self._decisions[-1].model_copy(deep=True) if self._decisions else None

    def decisions(self, limit: int = 50) -> List[OrchestratorDecision]:
        with self._lock:
            items = list(self._decisions)[-max(0, limit):]
            return [d.model_copy(deep=True) for d in items]

    def emergencies(self, include_arrived: bool = True) -> List[EmergencyEvent]:
        with self._lock:
            return [
                e.model_copy(deep=True)
                for e in self._emergencies.values()
                if include_arrived or e.phase != EmergencyPhase.ARRIVED
            ]
