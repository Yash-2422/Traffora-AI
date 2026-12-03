"""Single shared SUMO session.

The coordinator owns the ONE simulation all three agents use. It reuses TrafficMind's existing
``SimulationInterface`` (start / step / close, labelled TraCI connection, error handling) instead of
re-implementing TraCI start-up, and exposes that labelled connection to the other agents' adapters.

Everything SUMO-specific lives here (and in the adapters' reads). The decision logic never imports TraCI.

Applying an action is the ONLY path by which the orchestrator writes to a traffic light, and it refuses
anything that is not APPROVED by the safety validator in the current simulation step.
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence

from .config import SimulationSettings
from .exceptions import (
    SimulationConnectionError,
    SimulationEndedError,
    SimulationNotRunningError,
    UnsafeActionError,
)
from .schemas import (
    ActionKind,
    DecisionStatus,
    SignalAction,
    SignalLiveState,
    SignalPhaseInfo,
    SignalProgramInfo,
    ValidationOutcome,
    classify_phase_state,
    VehicleSnapshot,
)

logger = logging.getLogger(__name__)

_EMERGENCY_PREFIXES = ("amb_", "ambulance")      # same convention as GreenCorridor's config


def _optional_vehicle_string(method: Callable[[str], Any], vehicle_id: str) -> Optional[str]:
    try:
        value = method(vehicle_id)
        return str(value) if value is not None else None
    except Exception:
        return None


def _optional_vehicle_number(method: Callable[[str], Any], vehicle_id: str) -> Optional[float]:
    try:
        value = method(vehicle_id)
        return float(value) if value is not None else None
    except Exception:
        return None


@dataclass
class StepObservation:
    """What happened in one simulation step."""

    sim_time_s: float
    departed: List[str] = field(default_factory=list)
    arrived: List[str] = field(default_factory=list)


@dataclass
class TrafficSample:
    """Network-wide traffic measured directly from TraCI (independent of any agent)."""

    sim_time_s: float
    vehicles: int
    halting: int
    mean_waiting_time_s: float
    avg_queue_length_m: float


@dataclass
class ApplyResult:
    ok: bool
    sim_time_s: float
    detail: str = ""
    error: Optional[str] = None


def default_sim_factory(settings: SimulationSettings) -> Any:
    """Build TrafficMind's SimulationInterface for the shared scenario (imported lazily)."""
    from backend.agents.traffic_mind.config import SimulationConfig
    from backend.agents.traffic_mind.simulation_interface import SimulationInterface

    return SimulationInterface(SimulationConfig(
        scenario=settings.scenario, sumocfg=settings.resolved_sumocfg(), gui=settings.gui, seed=settings.seed,
        step_length=settings.step_length_s, end_time=settings.end_time_s, label=settings.label))


class SimulationCoordinator:
    """Starts, steps, observes and (for approved actions only) controls the shared simulation."""

    def __init__(self, settings: Optional[SimulationSettings] = None,
                 sim_factory: Optional[Callable[[SimulationSettings], Any]] = None) -> None:
        self.settings = settings or SimulationSettings()
        self._factory = sim_factory or default_sim_factory
        self._sim: Any = None
        self._lock = threading.RLock()
        self._programs: Dict[str, SignalProgramInfo] = {}
        self._tls_ids: List[str] = []
        self._finished_reason: Optional[str] = None
        self.depart_time_s: Dict[str, float] = {}
        self.arrival_time_s: Dict[str, float] = {}

    # ------------------------------------------------------------------ lifecycle
    @property
    def sim(self) -> Any:
        """The underlying TrafficMind ``SimulationInterface`` (for ``attach_simulation``)."""
        if self._sim is None:
            raise SimulationNotRunningError("The simulation has not been started.")
        return self._sim

    @property
    def connection(self) -> Any:
        """The labelled TraCI connection of the shared session (what GreenCorridor / ParkSense adapters read)."""
        sim = self.sim
        try:
            return sim._require_running()   # TrafficMind documents this accessor use for the orchestrator harness
        except Exception as exc:
            raise SimulationNotRunningError(str(exc)) from exc

    @property
    def is_running(self) -> bool:
        return bool(self._sim is not None and getattr(self._sim, "is_running", False)) and self._finished_reason is None

    @property
    def has_ended(self) -> bool:
        return self._finished_reason is not None or bool(self._sim is not None and getattr(self._sim, "has_ended", False))

    @property
    def end_reason(self) -> Optional[str]:
        return self._finished_reason

    @property
    def sim_time_s(self) -> float:
        if self._sim is None or not getattr(self._sim, "is_running", False):
            return 0.0
        try:
            return float(self._sim.current_time)
        except Exception:
            return 0.0

    def start(self) -> None:
        """Start the ONE shared simulation. Raises SimulationConnectionError on failure."""
        with self._lock:
            if self._sim is not None and getattr(self._sim, "is_running", False):
                logger.warning("Simulation already running; start() ignored.")
                return
            self._finished_reason = None
            self._programs.clear()
            self.depart_time_s.clear()
            self.arrival_time_s.clear()
            try:
                self._sim = self._factory(self.settings)
                self._sim.start()
                conn = self._sim._require_running()
                self._tls_ids = sorted(conn.trafficlight.getIDList())
            except SimulationConnectionError:
                self._sim = None
                raise
            except Exception as exc:
                self._sim = None
                raise SimulationConnectionError(f"Could not start the shared simulation: {exc}") from exc
            logger.info("Shared simulation started: %d traffic lights", len(self._tls_ids))

    def close(self) -> None:
        """Close the session. Safe to call repeatedly."""
        with self._lock:
            if self._sim is not None:
                try:
                    self._sim.close()
                except Exception as exc:  # already dead is fine
                    logger.warning("Error while closing the simulation: %s", exc)
            self._programs.clear()
            if self._finished_reason is None:
                self._finished_reason = "closed"

    # ------------------------------------------------------------------ stepping
    def step(self) -> StepObservation:
        """Advance exactly one simulation step and report departures and arrivals.

        Raises SimulationEndedError at the end time / when no vehicles remain, and
        SimulationConnectionError if SUMO disappears."""
        with self._lock:
            if not self.is_running:
                if self._finished_reason in ("end_time", "no_vehicles_left"):
                    raise SimulationEndedError(f"The simulation has ended ({self._finished_reason}).")
                raise SimulationNotRunningError("The simulation is not running.")
            conn = self.connection
            try:
                if self.sim_time_s > 0 and int(conn.simulation.getMinExpectedNumber()) <= 0:
                    self._finished_reason = "no_vehicles_left"
                    raise SimulationEndedError("No vehicles are left in the simulation.")
                now = float(self._sim.step(1))
                obs = StepObservation(sim_time_s=now,
                                      departed=list(conn.simulation.getDepartedIDList()),
                                      arrived=list(conn.simulation.getArrivedIDList()))
            except SimulationEndedError:
                raise
            except Exception as exc:
                if type(exc).__name__ == "SimulationNotRunningError" and getattr(self._sim, "has_ended", False):
                    self._finished_reason = "end_time"
                    raise SimulationEndedError("The simulation reached its end time.") from exc
                self._finished_reason = "connection_lost"
                raise SimulationConnectionError(f"Lost the SUMO connection: {exc}") from exc
            for vid in obs.departed:
                self.depart_time_s[vid] = now
            for vid in obs.arrived:
                self.arrival_time_s[vid] = now
            if getattr(self._sim, "has_ended", False):
                self._finished_reason = "end_time"
            return obs

    # ------------------------------------------------------------------ observation
    def known_signal_ids(self) -> Sequence[str]:
        return list(self._tls_ids)

    def program_info(self, tls_id: str) -> SignalProgramInfo:
        """The program SUMO is running for this light (read from SUMO, cached until a plan is applied)."""
        with self._lock:
            cached = self._programs.get(tls_id)
            if cached is not None:
                return cached
            conn = self.connection
            try:
                program_id = conn.trafficlight.getProgram(tls_id)
                logics = conn.trafficlight.getAllProgramLogics(tls_id)
                logic = next((lg for lg in logics if lg.programID == program_id), logics[0])
                info = SignalProgramInfo(
                    tls_id=tls_id, program_id=str(program_id),
                    phases=[SignalPhaseInfo(index=i, state=p.state, duration_s=float(p.duration),
                                            kind=classify_phase_state(p.state))
                            for i, p in enumerate(logic.phases)])
            except Exception as exc:
                raise SimulationConnectionError(f"Could not read the signal program of {tls_id}: {exc}") from exc
            self._programs[tls_id] = info
            return info

    def signal_links(self, tls_id: str) -> Optional[List[Dict[str, Any]]]:
        """Which approach each signal index controls (from SUMO's controlled links); None if SUMO cannot say."""
        cache = self.__dict__.setdefault("_links_cache", {})
        if tls_id in cache:
            return cache[tls_id]
        out: Optional[List[Dict[str, Any]]]
        try:
            raw = self.connection.trafficlight.getControlledLinks(tls_id)
            out = []
            for idx, group in enumerate(raw):
                if not group:
                    continue
                in_lane, out_lane = group[0][0], group[0][1]
                out.append({"index": idx, "in_edge": in_lane.rsplit("_", 1)[0], "out_edge": out_lane.rsplit("_", 1)[0]})
        except Exception:
            out = None
        cache[tls_id] = out
        return out

    def signal_state_string(self, tls_id: str) -> Optional[str]:
        try:
            return str(self.connection.trafficlight.getRedYellowGreenState(tls_id))
        except Exception:
            return None

    def live_state(self, tls_id: str) -> SignalLiveState:
        conn = self.connection
        try:
            now = float(conn.simulation.getTime())
            elapsed = None
            if hasattr(conn.trafficlight, "getSpentDuration"):
                try:
                    elapsed = max(0.0, float(conn.trafficlight.getSpentDuration(tls_id)))
                except Exception:
                    elapsed = None
            return SignalLiveState(
                tls_id=tls_id, sim_time_s=now, phase_index=int(conn.trafficlight.getPhase(tls_id)),
                remaining_s=max(0.0, float(conn.trafficlight.getNextSwitch(tls_id)) - now), elapsed_s=elapsed)
        except Exception as exc:
            raise SimulationConnectionError(f"Could not read the live state of {tls_id}: {exc}") from exc

    def vehicle_snapshot(self) -> List[VehicleSnapshot]:
        """Read live vehicle positions and motion from the shared TraCI connection."""
        try:
            conn = self.connection
            now = float(conn.simulation.getTime())
            snapshots: List[VehicleSnapshot] = []
            for vehicle_id in sorted(conn.vehicle.getIDList()):
                try:
                    x, y = conn.vehicle.getPosition(vehicle_id)
                    route = list(conn.vehicle.getRoute(vehicle_id))
                    snapshots.append(VehicleSnapshot(
                        vehicle_id=str(vehicle_id),
                        sim_time_s=now,
                        x=float(x),
                        y=float(y),
                        angle_deg=float(conn.vehicle.getAngle(vehicle_id)),
                        speed_mps=max(0.0, float(conn.vehicle.getSpeed(vehicle_id))),
                        road_id=_optional_vehicle_string(conn.vehicle.getRoadID, vehicle_id),
                        lane_id=_optional_vehicle_string(conn.vehicle.getLaneID, vehicle_id),
                        lane_position_m=_optional_vehicle_number(conn.vehicle.getLanePosition, vehicle_id),
                        distance_travelled_m=max(0.0, _optional_vehicle_number(
                            conn.vehicle.getDistance, vehicle_id) or 0.0),
                        waiting_time_s=max(0.0, _optional_vehicle_number(
                            conn.vehicle.getWaitingTime, vehicle_id) or 0.0),
                        vehicle_type=_optional_vehicle_string(conn.vehicle.getTypeID, vehicle_id),
                        vehicle_class=_optional_vehicle_string(conn.vehicle.getVehicleClass, vehicle_id),
                        is_emergency=self.is_emergency_id(str(vehicle_id)),
                        route_edges=route,
                        route_index=_optional_vehicle_number(conn.vehicle.getRouteIndex, vehicle_id),
                    ))
                except Exception:
                    # Vehicles can depart or arrive between TraCI calls. Skip only that vehicle.
                    continue
            return snapshots
        except Exception as exc:
            logger.debug("Vehicle snapshot unavailable: %s", exc)
            return []

    def sample_traffic(self) -> TrafficSample:
        """Waiting time, halting vehicles and queue length straight from SUMO (same for every control mode)."""
        obs = self.sim.read_observation()
        waits = sum(e.waiting_time_sum_s for e in obs.edges)
        queues = [e.queue_length_m for e in obs.edges if e.queue_length_m > 0]
        return TrafficSample(
            sim_time_s=obs.time_s, vehicles=obs.total_vehicles, halting=sum(e.halting_count for e in obs.edges),
            mean_waiting_time_s=(waits / obs.total_vehicles) if obs.total_vehicles else 0.0,
            avg_queue_length_m=(sum(queues) / len(queues)) if queues else 0.0)

    def is_emergency_id(self, vehicle_id: str) -> bool:
        return vehicle_id.startswith(_EMERGENCY_PREFIXES)

    # ------------------------------------------------------------------ control
    def apply(self, action: SignalAction) -> ApplyResult:
        """Send one APPROVED, validated action to SUMO.

        Raises UnsafeActionError if the action was not approved by the safety validator in this very
        simulation step. A SUMO-side refusal is reported in the result (the action is marked FAILED);
        a lost connection raises SimulationConnectionError."""
        with self._lock:
            now = self.sim_time_s
            v = action.validation
            if (action.status != DecisionStatus.APPROVED or v is None or v.outcome != ValidationOutcome.ACCEPT
                    or abs(v.sim_time_s - now) > 1e-6):
                raise UnsafeActionError(
                    f"Refusing to apply {action.action_id}: it is not approved by the safety validator "
                    f"for simulation time {now:g}s (status={action.status.value}).")
            conn = self.connection
            tls = action.tls_id
            try:
                if action.kind == ActionKind.APPLY_GREEN_PLAN:
                    detail = self._apply_plan(conn, action)
                else:
                    conn.trafficlight.setPhaseDuration(tls, float(action.duration_s))
                    detail = f"setPhaseDuration({tls}, {action.duration_s:g})"
            except Exception as exc:
                name = type(exc).__name__
                if name == "FatalTraCIError":
                    self._finished_reason = "connection_lost"
                    raise SimulationConnectionError(f"Lost the SUMO connection while applying {action.action_id}: {exc}") from exc
                action.status = DecisionStatus.FAILED
                action.apply_error = f"{name}: {exc}"
                return ApplyResult(ok=False, sim_time_s=now, error=action.apply_error)
            action.status = DecisionStatus.APPLIED
            action.applied_sim_time_s = now
            logger.info("Applied %s", detail)
            return ApplyResult(ok=True, sim_time_s=now, detail=detail)

    def _apply_plan(self, conn: Any, action: SignalAction) -> str:
        """Install new green durations at a cycle start; clearance phases and phase order are untouched.

        Mirrors TrafficMind's own harness (``scripts/evaluate_signals.py``): rewrite the green durations
        of the running program, then ``setPhase`` to the phase that is *already running* (so the signal
        does not jump) and shorten its remaining time by what has been spent."""
        tls = action.tls_id
        live = self.live_state(tls)
        info = self.program_info(tls)
        first_green = info.green_phase_indices[0]
        if live.phase_index != first_green or live.phase_index != action.expected_phase_index:
            raise UnsafeActionError(f"Refusing plan for {tls}: not at the start of the cycle")
        program_id = conn.trafficlight.getProgram(tls)
        logic = next(lg for lg in conn.trafficlight.getAllProgramLogics(tls) if lg.programID == program_id)
        for idx, green in action.green_plan.items():
            ph = logic.phases[idx]
            ph.duration = ph.minDur = ph.maxDur = float(green)
        conn.trafficlight.setProgramLogic(tls, logic)
        conn.trafficlight.setPhase(tls, live.phase_index)          # same phase: no jump
        spent = live.elapsed_s if live.elapsed_s is not None else 0.0
        conn.trafficlight.setPhaseDuration(tls, max(1.0, action.green_plan[live.phase_index] - spent))
        self._programs.pop(tls, None)                               # re-read the program next time
        return f"setProgramLogic({tls}, greens={dict(sorted(action.green_plan.items()))})"