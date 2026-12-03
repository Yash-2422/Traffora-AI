"""The Central Orchestrator: one coordinated workflow over one shared SUMO session.

Per simulation step::

    step SUMO -> poll agents -> update shared state -> submit/process events -> decide (priority rules)
      -> validate every signal action -> apply only approved actions -> record decisions and metrics

Public interface: ``initialize()``, ``start()``, ``run_step()``, ``process_events()``,
``get_city_state()``, ``get_system_status()``, ``shutdown()``.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from .adapters import AgentContext, AgentOutput
from .agent_registry import AgentRegistry, build_default_registry
from .config import OrchestratorConfig
from .decision_engine import DecisionEngine
from .event_manager import EventManager
from .exceptions import (
    OrchestratorError,
    SimulationConnectionError,
    SimulationEndedError,
    SimulationNotRunningError,
)
from .metrics import GreenAudit, MetricsCollector
from .safety_validator import SafetyValidator
from .schemas import (
    AgentName,
    CityState,
    ControlMode,
    DecisionStatus,
    EmergencyPhase,
    EventType,
    OrchestratorDecision,
    OrchestratorEvent,
    SignalAction,
    SystemMetrics,
    ValidationOutcome,
)
from .shared_state import SharedState
from .simulation_coordinator import SimulationCoordinator

logger = logging.getLogger(__name__)

_SIGNAL_HISTORY_LIMIT = 10_000


@dataclass
class StepResult:
    sim_time_s: float
    finished: bool = False
    decision: Optional[OrchestratorDecision] = None
    events: List[OrchestratorEvent] = field(default_factory=list)
    latency_ms: float = 0.0
    errors: List[str] = field(default_factory=list)


class Orchestrator:
    def __init__(
        self,
        config: Optional[OrchestratorConfig] = None,
        mode: ControlMode = ControlMode.FULL,
        coordinator: Optional[SimulationCoordinator] = None,
        registry: Optional[AgentRegistry] = None,
        shared_state: Optional[SharedState] = None,
        event_manager: Optional[EventManager] = None,
        decision_engine: Optional[DecisionEngine] = None,
        validator: Optional[SafetyValidator] = None,
    ) -> None:
        self.config = config or OrchestratorConfig()
        self.mode = mode
        self.coordinator = coordinator or SimulationCoordinator(self.config.simulation)
        self.registry = registry or build_default_registry(mode)
        self.state = shared_state or SharedState(self.config.decision_history)
        self.events = event_manager or EventManager(self.config.events)
        self.engine = decision_engine or DecisionEngine(self.config.decision)
        self.validator = validator or SafetyValidator(
            self.coordinator, self.config.safety, self.config.decision.emergency_lookahead_intersections)
        self.metrics = MetricsCollector(mode)
        self._initialized = False
        self._stop = threading.Event()
        self._step_events: List[OrchestratorEvent] = []
        self._step_recs: List[Any] = []
        self._reject_backoff: Dict[Any, float] = {}
        self.green_audit = GreenAudit()
        self.vehicles_departed = 0
        self.signal_snapshot: Dict[str, Any] = {}      # replaced atomically each step; safe to read from the API thread
        self.signal_history: List[Dict[str, Any]] = []
        self.agent_outputs: Dict[str, Dict[str, Any]] = {}   # latest raw agent outputs (analytics endpoints)
        self.events.register_handler(EventType.SIGNAL_PRIORITY_REQUEST, self._on_priority_request)

    # ------------------------------------------------------------------ lifecycle
    _REJECT_BACKOFF_S = 5.0

    def initialize(self) -> Dict[str, Any]:
        """Start the shared simulation, initialise the agents (failures are contained)."""
        self.coordinator.start()
        self.signal_snapshot = {}
        self.signal_history = []
        ctx = AgentContext(self.coordinator, self.config)
        self.registry.initialize_all(ctx)
        for name, st in self.registry.statuses().items():
            self.state.update_agent_status(st)
        self.state.set_simulation(self.coordinator.sim_time_s, self.coordinator.is_running)
        self._initialized = True
        logger.info("Orchestrator initialised in %s mode; agents available: %s",
                    self.mode.value, [n.value for n in self.registry.available()])
        return self.get_system_status()

    def start(self, max_steps: Optional[int] = None) -> SystemMetrics:
        """Run steps until the simulation ends, ``stop()`` is called, or ``max_steps`` is reached."""
        if not self._initialized:
            self.initialize()
        self._stop.clear()
        steps = 0
        while not self._stop.is_set() and (max_steps is None or steps < max_steps):
            result = self.run_step()
            steps += 1
            if result.finished:
                break
        return self.metrics.snapshot()

    def stop(self) -> None:
        self._stop.set()

    def shutdown(self) -> None:
        """Release every agent and close the simulation. Safe to call more than once."""
        self._stop.set()
        self.registry.shutdown_all()
        self.coordinator.close()
        self.state.set_simulation(self.state.city_state().sim_time_s, False)
        self._initialized = False

    # ------------------------------------------------------------------ one step
    def run_step(self) -> StepResult:
        if not self._initialized:
            raise SimulationNotRunningError("initialize() must be called before run_step().")
        t0 = time.perf_counter()
        try:
            obs = self.coordinator.step()
        except (SimulationEndedError, SimulationNotRunningError):
            self.state.set_simulation(self.coordinator.sim_time_s, False)
            return StepResult(sim_time_s=self.coordinator.sim_time_s, finished=True)
        except SimulationConnectionError as exc:
            self.state.set_simulation(self.coordinator.sim_time_s, False)
            return StepResult(sim_time_s=self.coordinator.sim_time_s, finished=True, errors=[str(exc)])
        now = obs.sim_time_s
        self.state.set_simulation(now, True)
        self.events.advance_clock(now)
        self._record_arrivals(obs)

        # 1. poll agents (each one is contained: a failure degrades it, never the step)
        self._step_events, self._step_recs, errors = [], [], []
        for adapter in self.registry.adapters():
            out = adapter.poll(now)
            self._absorb(adapter.name, out, errors)
            self.state.update_agent_status(adapter.status)
        self.state.update_vehicles(self.coordinator.vehicle_snapshot())
        self._sample_metrics(now)
        self._audit_greens(now)

        # 2. events, 3. decide, 4. validate, 5. apply
        processed = self.process_events()
        decision = self._decide_validate_apply(now, processed)
        latency_ms = (time.perf_counter() - t0) * 1000.0
        self.metrics.record_step(now, latency_ms, self.state.city_state().agents)
        return StepResult(sim_time_s=now, finished=self.coordinator.has_ended, decision=decision,
                          events=processed, latency_ms=latency_ms, errors=errors)

    def process_events(self) -> List[OrchestratorEvent]:
        """Submit this step's agent events and process every pending event in priority order."""
        self.events.submit_many(self._step_events)
        self._step_events = []
        return self.events.process(self.coordinator.sim_time_s)

    # ------------------------------------------------------------------ internals
    def _absorb(self, name: AgentName, out: AgentOutput, errors: List[str]) -> None:
        errors.extend(out.errors)
        if out.traffic is not None:
            self.state.update_traffic(out.traffic)
        if out.parking is not None:
            self.state.update_parking(out.parking)
        for e in out.emergencies:
            if e.phase == EmergencyPhase.ARRIVED and e.vehicle_id in {x.vehicle_id for x in self.state.emergencies()
                                                                      if x.phase == EmergencyPhase.ARRIVED}:
                continue
            self.state.update_emergency(e)
        self._step_events.extend(out.events)
        self._step_recs.extend(out.recommendations)
        if out.raw:
            self.agent_outputs[name.value] = out.raw

    def _audit_greens(self, now: float) -> None:
        try:
            locked = set(self.state.city_state().locked_junctions)
            snap: Dict[str, Any] = {}
            transitions: List[Dict[str, Any]] = []
            for tls in self.coordinator.connection.trafficlight.getIDList():
                live = self.coordinator.live_state(tls)
                program = self.coordinator.program_info(tls)
                kind = program.phases[live.phase_index].kind
                self.green_audit.observe(now, tls, live.phase_index, live.elapsed_s or 0.0, kind, tls in locked)
                state = self.coordinator.signal_state_string(tls)
                item = {"tls_id": tls, "sim_time_s": now, "phase_index": live.phase_index, "phase_kind": kind,
                        "remaining_s": live.remaining_s, "elapsed_s": live.elapsed_s,
                        "state": state, "emergency_locked": tls in locked,
                        "links": self.coordinator.signal_links(tls),
                        "program": [p.model_dump(mode="json") for p in program.phases]}
                snap[tls] = item
                previous = self.signal_snapshot.get(tls)
                if (previous is None or previous["phase_index"] != live.phase_index
                        or previous["state"] != state or previous["emergency_locked"] != (tls in locked)):
                    transitions.append({
                        "tls_id": tls, "sim_time_s": now, "phase_index": live.phase_index,
                        "phase_kind": kind, "state": state, "emergency_locked": tls in locked,
                    })
            self.signal_snapshot = snap
            if transitions:
                self.signal_history = (self.signal_history + transitions)[-_SIGNAL_HISTORY_LIMIT:]
        except Exception:                                   # an audit must never disturb the run
            logger.debug("green audit skipped at t=%s", now, exc_info=True)

    def _record_arrivals(self, obs: Any) -> None:
        self.vehicles_departed += len(getattr(obs, "departed", []) or [])
        for vid in obs.arrived:
            self.metrics.record_arrival(vid, self.coordinator.depart_time_s.get(vid), obs.sim_time_s,
                                        self.coordinator.is_emergency_id(vid))

    def _sample_metrics(self, now: float) -> None:
        """Traffic metrics come straight from SUMO on the sample cadence, identical in every control mode."""
        interval = self.config.simulation.sample_interval_s
        if int(round(now)) % interval == 0:
            try:
                s = self.coordinator.sample_traffic()
                self.metrics.record_traffic(now, s.mean_waiting_time_s, s.avg_queue_length_m)
            except Exception as exc:
                logger.warning("Traffic sampling failed: %s", exc)
            parking = self.state.city_state().parking
            if parking is not None:
                self.metrics.record_parking(parking.overall_occupancy_pct)

    def _on_priority_request(self, event: OrchestratorEvent) -> None:
        rid = event.payload.get("request_id")
        if rid:
            self.metrics.record_priority_request(rid, event.sim_time_s)

    def _decide_validate_apply(self, now: float, processed: List[OrchestratorEvent]) -> Optional[OrchestratorDecision]:
        city = self.state.city_state()
        locked = self.engine.locked_junctions(city, now)
        self.state.set_locked_junctions(locked)
        city = self.state.city_state()
        recs, self._step_recs = self._step_recs, []
        decision = self.engine.decide(now, city, recs, processed)
        if decision is None:
            return None
        for action in decision.signal_actions:
            if action.status != DecisionStatus.PROPOSED:
                continue                                  # superseded / deferred by the engine
            key = (action.tls_id, action.kind.value)
            if now < self._reject_backoff.get(key, -1.0):
                # the identical proposal was just rejected for exceeding the green limit: do not re-validate or
                # re-count it every step (GreenCorridor re-proposes each second); the validator stays authoritative.
                action.status = DecisionStatus.DEFERRED
                action.reason = f"{action.reason} | not retried: same action was just rejected by the safety validator".strip(" |")
                continue
            summary = self.validator.validate(action, city)
            action.validation = summary
            if summary.outcome == ValidationOutcome.ACCEPT:
                action.status = DecisionStatus.APPROVED
                self._apply(action, now)
            elif summary.outcome == ValidationOutcome.DEFER:
                action.status = DecisionStatus.DEFERRED
            else:
                action.status = DecisionStatus.REJECTED
                if str(summary.message).startswith("MAX_GREEN"):
                    self._reject_backoff[key] = now + self._REJECT_BACKOFF_S
                logger.warning("Rejected %s on %s: %s", action.kind.value, action.tls_id, summary.message)
        self.state.record_decision(decision)
        self.metrics.record_decision(decision)
        return decision

    def _apply(self, action: SignalAction, now: float) -> None:
        try:
            result = self.coordinator.apply(action)
        except SimulationConnectionError:
            action.status = DecisionStatus.FAILED
            raise
        if not result.ok:
            return
        self.engine.notify_applied(action, now)
        adapter = self.registry.get_optional(action.source_agent)
        if adapter is not None:
            adapter.on_action_applied(action)
        if action.request_id:
            self.metrics.record_priority_applied(action.request_id, now)

    # ------------------------------------------------------------------ queries
    def get_city_state(self) -> CityState:
        return self.state.city_state()

    def get_system_status(self) -> Dict[str, Any]:
        city = self.state.city_state()
        return {
            "mode": self.mode.value, "initialized": self._initialized,
            "simulation_running": self.coordinator.is_running, "sim_time_s": city.sim_time_s,
            "end_reason": self.coordinator.end_reason,
            "agents": {k: v.model_dump(mode="json") for k, v in city.agents.items()},
            "locked_junctions": city.locked_junctions, "emergency_active": city.emergency_active,
            "event_counts": self.events.counts(), "metrics": self.metrics.snapshot().model_dump(mode="json"),
        }