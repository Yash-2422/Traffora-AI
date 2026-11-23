"""Measured metrics only. Anything the simulation cannot measure stays ``None``."""

from __future__ import annotations

import statistics
import threading
from typing import Any, Dict, List, Optional

from .schemas import AgentStatus, ControlMode, DecisionStatus, OrchestratorDecision, SystemMetrics


class MetricsCollector:
    def __init__(self, mode: ControlMode = ControlMode.FULL) -> None:
        self.mode = mode
        self._lock = threading.RLock()
        self.reset()

    def reset(self) -> None:
        with self._lock:
            self._waits: List[float] = []
            self._queues: List[float] = []
            self._parking: List[float] = []
            self._travel: List[float] = []
            self._latency_ms: List[float] = []
            self._counts: Dict[str, int] = {"accepted": 0, "rejected": 0, "deferred": 0, "superseded": 0}
            self._emergency_travel: Optional[float] = None
            self._request_first: Dict[str, float] = {}
            self._response_s: Optional[float] = None
            self._steps = 0
            self._sim_time = 0.0
            self._agents: Dict[str, float] = {}

    def record_traffic(self, sim_time_s: float, mean_wait_s: float, avg_queue_m: float) -> None:
        with self._lock:
            self._waits.append(mean_wait_s)
            self._queues.append(avg_queue_m)

    def record_parking(self, occupancy_pct: float) -> None:
        with self._lock:
            self._parking.append(occupancy_pct)

    def record_arrival(self, vehicle_id: str, depart_s: Optional[float], arrive_s: float, emergency: bool) -> None:
        if depart_s is None:
            return
        with self._lock:
            if emergency:
                self._emergency_travel = arrive_s - depart_s
            else:
                self._travel.append(arrive_s - depart_s)

    def record_priority_request(self, request_id: str, sim_time_s: float) -> None:
        with self._lock:
            self._request_first.setdefault(request_id, sim_time_s)

    def record_priority_applied(self, request_id: Optional[str], sim_time_s: float) -> None:
        """Response time = from the priority request to the first action actually applied for it."""
        with self._lock:
            if request_id in self._request_first and self._response_s is None:
                self._response_s = sim_time_s - self._request_first[request_id]

    def record_decision(self, decision: OrchestratorDecision) -> None:
        with self._lock:
            for a in decision.signal_actions:
                key = {DecisionStatus.APPLIED: "accepted", DecisionStatus.APPROVED: "accepted",
                       DecisionStatus.REJECTED: "rejected", DecisionStatus.FAILED: "rejected",
                       DecisionStatus.DEFERRED: "deferred", DecisionStatus.SUPERSEDED: "superseded"}.get(a.status)
                if key:
                    self._counts[key] += 1

    def record_step(self, sim_time_s: float, latency_ms: float, agents: Dict[str, AgentStatus]) -> None:
        with self._lock:
            self._steps += 1
            self._sim_time = sim_time_s
            self._latency_ms.append(latency_ms)
            self._agents = {k: v.availability_pct for k, v in agents.items()}

    def snapshot(self) -> SystemMetrics:
        with self._lock:
            def mean(xs: List[float]) -> Optional[float]:
                return round(statistics.fmean(xs), 3) if xs else None

            return SystemMetrics(
                sim_time_s=self._sim_time, mode=self.mode,
                avg_vehicle_waiting_time_s=mean(self._waits), avg_queue_length_m=mean(self._queues),
                avg_travel_time_s=mean(self._travel), vehicles_arrived=len(self._travel),
                emergency_travel_time_s=self._emergency_travel,
                emergency_priority_response_time_s=self._response_s,
                parking_occupancy_pct=mean(self._parking), parking_search_time_s=None,
                decisions_accepted=self._counts["accepted"], decisions_rejected=self._counts["rejected"],
                decisions_deferred=self._counts["deferred"], decisions_superseded=self._counts["superseded"],
                orchestrator_latency_ms_avg=mean(self._latency_ms),
                orchestrator_latency_ms_max=round(max(self._latency_ms), 3) if self._latency_ms else None,
                agent_availability_pct=dict(self._agents), steps=self._steps)


class GreenAudit:
    """Measures the green durations SUMO actually ran (independent of what any agent proposed)."""

    def __init__(self) -> None:
        self._last: Dict[str, tuple] = {}          # tls -> (phase_index, last elapsed_s, was_emergency, kind)
        self.completed: List[Dict[str, Any]] = []

    def observe(self, now: float, tls_id: str, phase_index: int, elapsed_s: float, kind: str, emergency: bool) -> None:
        prev = self._last.get(tls_id)
        if prev is not None and (phase_index != prev[0] or elapsed_s + 1e-6 < prev[1]):
            if prev[3] == "green":
                self.completed.append({"tls_id": tls_id, "phase": prev[0], "green_s": round(prev[1] + 1.0, 1),
                                       "ended_at_s": now, "emergency": prev[2]})
        was_emerg = emergency or (prev is not None and prev[0] == phase_index and prev[2])
        self._last[tls_id] = (phase_index, elapsed_s, bool(was_emerg), kind)

    def summary(self, normal_cap_s: float, emergency_cap_s: float) -> Dict[str, Any]:
        def worst(rows):
            return max((r["green_s"] for r in rows), default=None)
        normal = [r for r in self.completed if not r["emergency"]]
        emerg = [r for r in self.completed if r["emergency"]]
        return {"greens_measured": len(self.completed),
                "max_green_normal_s": worst(normal), "max_green_emergency_s": worst(emerg),
                "over_normal_cap": [r for r in normal if r["green_s"] > normal_cap_s + 1.5],
                "over_emergency_cap": [r for r in emerg if r["green_s"] > emergency_cap_s + 1.5],
                "note": "durations read from SUMO's own phase timer, +1 s step resolution"}