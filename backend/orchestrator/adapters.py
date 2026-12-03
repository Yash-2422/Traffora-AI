"""Adapters between the orchestrator and the three existing agents.

Each adapter wraps the agent's REAL public interface (found by reading its source, not assumed) and
converts its outputs with :mod:`converters`. The agents themselves are not modified and still run
stand-alone.

How the single shared SUMO session works with three agents that were written independently:

* TrafficMind  - takes the coordinator's ``SimulationInterface`` via ``attach_simulation(sim)``.
* GreenCorridor - its components accept any TraCI connection object, so they are given the coordinator's
                  labelled connection wrapped in :class:`GatedTraciConnection`. The wrapper turns the
                  agent's only signal write (``trafficlight.setPhaseDuration``) into a *proposal* and
                  blocks every other traffic-light setter. Nothing GreenCorridor asks for reaches SUMO
                  until the decision engine, safety validator and coordinator have approved it.
* ParkSense    - its monitor reads the global ``traci`` module. The adapter instead reads
                  ``parkingarea.getVehicleIDs`` from the shared connection and feeds the agent through its
                  public ``monitor.sync_zone``, so no global TraCI state is involved.

Only the agent modules are imported lazily, so a missing dependency disables one agent, not the system.
"""

from __future__ import annotations

import logging
import xml.etree.ElementTree as ET
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import timedelta
from types import SimpleNamespace
from typing import Any, Callable, Dict, List, Optional, Set

from .config import OrchestratorConfig
from .converters import (
    emergency_event_from_agent,
    emergency_events_for_requests,
    parking_events_from_states,
    parking_recommendations_from_agent,
    parking_state_from_agent,
    signal_action_from_priority_call,
    signal_actions_from_traffic_mind,
    traffic_events_from_agent,
    traffic_state_from_agent,
)
from .exceptions import (
    AgentCallError,
    AgentInitializationError,
    DirectSignalControlBlockedError,
)
from .schemas import (
    ActionKind,
    AgentHealth,
    AgentName,
    AgentRecommendation,
    AgentStatus,
    EmergencyEvent,
    EmergencyPhase,
    EventPriority,
    EventType,
    OrchestratorEvent,
    ParkingState,
    SignalAction,
    TrafficState,
)
from .simulation_coordinator import SimulationCoordinator

logger = logging.getLogger(__name__)


# --------------------------------------------------------------------------- #
# Shared types
# --------------------------------------------------------------------------- #
@dataclass
class AgentContext:
    coordinator: SimulationCoordinator
    config: OrchestratorConfig


@dataclass
class AgentOutput:
    """Everything one adapter produced in one poll, already in orchestrator contracts."""

    traffic: Optional[TrafficState] = None
    parking: Optional[ParkingState] = None
    emergencies: List[EmergencyEvent] = field(default_factory=list)
    events: List[OrchestratorEvent] = field(default_factory=list)
    recommendations: List[AgentRecommendation] = field(default_factory=list)
    errors: List[str] = field(default_factory=list)
    raw: Dict[str, Any] = field(default_factory=dict)


class AgentAdapter(ABC):
    """Common lifecycle, health tracking and error containment."""

    name: AgentName

    def __init__(self) -> None:
        self._status = AgentStatus(agent=self.name)
        self._ctx: Optional[AgentContext] = None

    # ---- lifecycle -------------------------------------------------------
    def initialize(self, ctx: AgentContext) -> AgentStatus:
        self._ctx = ctx
        try:
            self._initialize(ctx)
        except AgentInitializationError as exc:
            self._fail_init(str(exc))
            raise
        except Exception as exc:
            msg = f"{type(exc).__name__}: {exc}"
            self._fail_init(msg)
            raise AgentInitializationError(f"{self.name.value} failed to initialise: {msg}") from exc
        self._status = AgentStatus(agent=self.name, health=AgentHealth.READY, available=True)
        return self.status

    def _fail_init(self, message: str) -> None:
        self._status = AgentStatus(agent=self.name, health=AgentHealth.UNAVAILABLE, available=False, last_error=message)
        logger.error("%s unavailable: %s", self.name.value, message)

    def poll(self, sim_time_s: float) -> AgentOutput:
        """Run the agent for this step. Never raises: a failing agent degrades, the system continues."""
        if not self._status.available:
            return AgentOutput()
        try:
            out = self._poll(sim_time_s)
        except Exception as exc:
            self._record_failure(f"{type(exc).__name__}: {exc}", sim_time_s)
            return AgentOutput(errors=[str(exc)])
        if out.errors:
            self._record_failure("; ".join(out.errors), sim_time_s)
        elif self._did_work:
            self._status = self._status.model_copy(update={
                "health": AgentHealth.READY, "calls_ok": self._status.calls_ok + 1,
                "last_success_sim_time_s": sim_time_s})
        return out

    _did_work = True   # adapters on a slower cadence set this False for steps where they did nothing

    def _record_failure(self, message: str, sim_time_s: float) -> None:
        logger.warning("%s call failed at t=%.0f: %s", self.name.value, sim_time_s, message)
        self._status = self._status.model_copy(update={
            "health": AgentHealth.DEGRADED, "calls_failed": self._status.calls_failed + 1, "last_error": message})

    def shutdown(self) -> None:
        try:
            self._shutdown()
        except Exception as exc:
            logger.warning("%s shutdown error: %s", self.name.value, exc)
        self._status = self._status.model_copy(update={"health": AgentHealth.STOPPED, "available": False})

    @property
    def status(self) -> AgentStatus:
        return self._status.model_copy()

    def on_action_applied(self, action: SignalAction) -> None:
        """Tell the agent an action it proposed was really applied (default: nothing to do)."""

    # ---- implemented per agent -------------------------------------------
    @abstractmethod
    def _initialize(self, ctx: AgentContext) -> None: ...

    @abstractmethod
    def _poll(self, sim_time_s: float) -> AgentOutput: ...

    def _shutdown(self) -> None:
        return None


# --------------------------------------------------------------------------- #
# TrafficMind
# --------------------------------------------------------------------------- #
class TrafficMindAdapter(AgentAdapter):
    """Calls TrafficMind's four public functions in the documented order, once per sample."""

    name = AgentName.TRAFFIC_MIND

    def __init__(self, module: Any = None) -> None:
        super().__init__()
        self._tm = module
        self._last_sample_s: Optional[float] = None
        self._interval = 5

    def _initialize(self, ctx: AgentContext) -> None:
        if self._tm is None:
            import backend.agents.traffic_mind.agent as tm  # lazy: only this agent fails if its deps are missing

            self._tm = tm
        self._interval = ctx.config.simulation.sample_interval_s
        self._tm.reset_agent()
        try:
            self._tm.attach_simulation(ctx.coordinator.sim)
        except Exception as exc:
            raise AgentInitializationError(f"TrafficMind could not attach to the shared simulation: {exc}") from exc

    def _stage_phase(self, junction_id: str) -> Dict[int, int]:
        program = self._tm.get_agent().advisor.program(junction_id)
        return {s.stage_id: s.green_phase for s in program.stages}

    def _poll(self, sim_time_s: float) -> AgentOutput:
        if self._last_sample_s is not None and sim_time_s - self._last_sample_s < self._interval - 1e-9:
            self._did_work = False
            return AgentOutput()
        self._did_work = True
        self._last_sample_s = sim_time_s
        out = AgentOutput()
        status = self._tm.get_traffic_status()
        if status.get("status") != "ok":
            raise AgentCallError(f"get_traffic_status: {status.get('code')}: {status.get('message')}")
        congestion = self._tm.detect_congestion()
        if congestion.get("status") != "ok":
            raise AgentCallError(f"detect_congestion: {congestion.get('code')}: {congestion.get('message')}")
        prediction = self._tm.predict_congestion()
        if prediction.get("status") != "ok":
            out.errors.append(f"predict_congestion: {prediction.get('code')}: {prediction.get('message')}")
            prediction = None                      # forecasts are optional; the rest of the cycle continues
        advice = self._tm.generate_signal_recommendation()
        if advice.get("status") != "ok":
            out.errors.append(f"generate_signal_recommendation: {advice.get('code')}: {advice.get('message')}")
            advice = None
        out.raw = {"status": status, "congestion": congestion, "prediction": prediction, "advice": advice}
        out.traffic = traffic_state_from_agent(status, congestion, prediction)
        out.events = traffic_events_from_agent(congestion, prediction, sim_time_s)
        if advice is not None:
            actions = signal_actions_from_traffic_mind(advice, status, self._stage_phase, sim_time_s)
            out.recommendations.append(AgentRecommendation(
                agent=self.name, sim_time_s=sim_time_s, signal_actions=actions,
                summary=f"{len(actions)} signal action(s) from TrafficMind"))
        return out

    def on_action_applied(self, action: SignalAction) -> None:
        """Tell TrafficMind the plan really running, so its next advice is measured against it."""
        if action.kind != ActionKind.APPLY_GREEN_PLAN:
            return
        advisor = self._tm.get_agent().advisor
        stage_of = {s.green_phase: s.stage_id for s in advisor.program(action.tls_id).stages}
        plan = {stage_of[p]: g for p, g in action.green_plan.items() if p in stage_of}
        try:
            advisor.set_current_plan(action.tls_id, plan)
        except Exception as exc:
            logger.warning("TrafficMind rejected the applied plan for %s: %s", action.tls_id, exc)

    def _shutdown(self) -> None:
        if self._tm is not None:
            self._tm.reset_agent()


# --------------------------------------------------------------------------- #
# GreenCorridor
# --------------------------------------------------------------------------- #
@dataclass
class CapturedCall:
    tls_id: str
    seconds: float


class _GatedTrafficLight:
    """Proxy of ``connection.trafficlight``: reads pass through, the one allowed write is captured."""

    def __init__(self, real: Any, sink: List[CapturedCall]) -> None:
        self._real = real
        self._sink = sink

    def setPhaseDuration(self, tls_id: str, phaseDuration: float) -> None:  # noqa: N802 (TraCI name)
        self._sink.append(CapturedCall(str(tls_id), float(phaseDuration)))

    def __getattr__(self, name: str) -> Any:
        if name.startswith("set"):
            raise DirectSignalControlBlockedError(
                f"trafficlight.{name}() is blocked: traffic lights are only changed by validated "
                f"orchestrator decisions (only setPhaseDuration is accepted, and only as a proposal).")
        return getattr(self._real, name)


class GatedTraciConnection:
    """The shared TraCI connection as seen by GreenCorridor. See the module docstring."""

    def __init__(self, real: Any) -> None:
        self._real = real
        self.captured: List[CapturedCall] = []
        self.trafficlight = _GatedTrafficLight(real.trafficlight, self.captured)

    def __getattr__(self, name: str) -> Any:       # everything else (simulation, vehicle, edge, ...) is read-through
        return getattr(self._real, name)


def _default_gc_components(gated: GatedTraciConnection) -> SimpleNamespace:
    """The real GreenCorridor objects, built exactly as its own journey monitor builds them."""
    from backend.agents.green_corridor.emergency_detector import EmergencyDetector
    from backend.agents.green_corridor.intersection_monitor import IntersectionMonitor
    from backend.agents.green_corridor.journey_monitor import JourneyMonitor
    from backend.agents.green_corridor.priority_manager import PriorityManager
    from backend.agents.green_corridor.route_planner import RoutePlanner

    detector = EmergencyDetector(gated)
    planner = RoutePlanner(gated)
    monitor = IntersectionMonitor(gated, planner)
    priority = PriorityManager(monitor)
    journey = JourneyMonitor(detector, monitor, planner)
    return SimpleNamespace(detector=detector, planner=planner, monitor=monitor, priority=priority, journey=journey)


class GreenCorridorAdapter(AgentAdapter):
    """Detects emergency vehicles, tracks them, and turns GreenCorridor's priority steps into proposals."""

    name = AgentName.GREEN_CORRIDOR

    def __init__(self, components_factory: Optional[Callable[[GatedTraciConnection], Any]] = None,
                 route_check_interval_s: float = 15.0) -> None:
        super().__init__()
        self._factory = components_factory or _default_gc_components
        self._gate: Optional[GatedTraciConnection] = None
        self._c: Any = None
        self._detected_at: Dict[str, float] = {}
        self._finished: Set[str] = set()
        self._seen_requests: Set[Any] = set()
        self._route_check_interval = route_check_interval_s
        self._last_route_check: Dict[str, float] = {}
        self._routes: Dict[str, Dict[str, Any]] = {}

    def _initialize(self, ctx: AgentContext) -> None:
        try:
            self._gate = GatedTraciConnection(ctx.coordinator.connection)
            self._c = self._factory(self._gate)
        except Exception as exc:
            raise AgentInitializationError(f"GreenCorridor could not be created on the shared connection: {exc}") from exc

    # ---- one step ---------------------------------------------------------
    def _poll(self, sim_time_s: float) -> AgentOutput:
        from backend.agents.green_corridor.emergency_detector import detect_emergency_vehicle  # noqa: F401
        from backend.agents.green_corridor.priority_manager import (
            generate_signal_priority_request,
            restore_normal_operation,
        )

        c, gate, out = self._c, self._gate, AgentOutput()
        gate.captured.clear()
        changes = c.detector.update()
        for vid in changes["new"]:
            self._on_detected(vid, sim_time_s, out)
        for vid in changes["arrived"]:
            self._finished.add(vid)

        requests: List[Dict[str, Any]] = []
        active = [v for v in c.detector.known_vehicle_ids() if v not in self._finished]
        for vid in active:
            envelope = generate_signal_priority_request(c.priority, vid)
            if not envelope["success"]:
                out.errors.append(f"generate_signal_priority_request({vid}): {envelope['error']['code']}")
                continue
            requests.extend(envelope["data"]["active_requests"])
            self._safe(lambda: c.journey.update(vid), out, f"journey.update({vid})")
            self._maybe_route_check(vid, sim_time_s, out)

        # vehicles that just arrived: hand every signal they still hold back (proposals, validated later)
        for vid in changes["arrived"]:
            for tls_id, req in list(c.priority._requests.items()):
                if req.vehicle_id == vid and req.state.value in ("GRANTED_EXTENDING", "GRANTED_TRUNCATING", "ACTIVE_GREEN"):
                    restore_normal_operation(c.priority, tls_id)
                    requests.append(req.to_dict())

        out.events.extend(emergency_events_for_requests(requests, self._seen_requests, sim_time_s))
        for vid in active + [v for v in changes["arrived"]]:
            ev = self._emergency_event(vid, requests, sim_time_s, out)
            if ev is not None:
                out.emergencies.append(ev)
                if ev.phase == EmergencyPhase.ARRIVED and (vid, "cleared") not in self._seen_requests:
                    self._seen_requests.add((vid, "cleared"))
                    out.events.append(OrchestratorEvent(
                        event_type=EventType.EMERGENCY_CLEARED, source_agent=self.name,
                        priority=EventPriority.P1_EMERGENCY, sim_time_s=sim_time_s, dedupe_key=f"cleared:{vid}",
                        payload={"vehicle_id": vid, "journey_time_s": ev.journey_time_s}))

        actions = self._captured_to_actions(requests, sim_time_s, out)
        if actions:
            out.recommendations.append(AgentRecommendation(
                agent=self.name, sim_time_s=sim_time_s, signal_actions=actions,
                summary=f"{len(actions)} signal priority proposal(s)"))
        return out

    # ---- helpers ------------------------------------------------------------
    def _safe(self, fn: Callable[[], Any], out: AgentOutput, label: str) -> Any:
        try:
            return fn()
        except Exception as exc:
            if getattr(exc, "code", None) in ("JOURNEY_NOT_STARTED", "VEHICLE_NOT_FOUND"):
                return None
            out.errors.append(f"{label}: {exc}")
            return None

    def _on_detected(self, vid: str, t: float, out: AgentOutput) -> None:
        c = self._c
        self._detected_at[vid] = t
        state = self._safe(lambda: c.detector.get_state(vid).to_dict(), out, f"get_state({vid})") or {"vehicle_id": vid}
        out.events.append(OrchestratorEvent(
            event_type=EventType.EMERGENCY_DETECTED, source_agent=self.name, priority=EventPriority.P1_EMERGENCY,
            sim_time_s=t, dedupe_key=f"detected:{vid}", payload=state))
        route = self._safe(lambda: c.planner.plan_for_vehicle(vid, apply=False).to_dict(), out, f"plan_for_vehicle({vid})")
        if route:
            self._routes[vid] = route
            out.events.append(OrchestratorEvent(
                event_type=EventType.EMERGENCY_ROUTE_UPDATE, source_agent=self.name,
                priority=EventPriority.P1_EMERGENCY, sim_time_s=t, dedupe_key=f"route:{vid}:initial",
                payload={"vehicle_id": vid, "edges": route["edges"], "distance_m": route["distance_m"],
                         "estimated_travel_time_s": route["estimated_travel_time_s"], "reason": "initial plan"}))

    def _maybe_route_check(self, vid: str, t: float, out: AgentOutput) -> None:
        if t - self._last_route_check.get(vid, -1e9) < self._route_check_interval:
            return
        self._last_route_check[vid] = t
        check = self._safe(lambda: self._c.planner.check_route(vid).to_dict(), out, f"check_route({vid})")
        if check and check.get("needs_recalculation"):
            out.events.append(OrchestratorEvent(
                event_type=EventType.EMERGENCY_ROUTE_UPDATE, source_agent=self.name,
                priority=EventPriority.P1_EMERGENCY, sim_time_s=t,
                dedupe_key=f"route:{vid}:{check.get('reason')}:{int(t // 60)}",
                payload={**{k: check.get(k) for k in ("vehicle_id", "reason", "blocked_edges", "estimated_gain_s")},
                         "applied": False}))      # recommendation only: the route is not changed by the orchestrator

    def _emergency_event(self, vid: str, requests: List[Dict[str, Any]], t: float, out: AgentOutput) -> Optional[EmergencyEvent]:
        c = self._c
        vehicle = self._safe(lambda: c.detector.get_state(vid).to_dict(), out, f"get_state({vid})")
        if vehicle is None:
            return None
        inter = None
        if vid not in self._finished:
            inter = self._safe(lambda: c.monitor.status(vid).to_dict(), out, f"intersection status({vid})")
        journey_time = None
        metrics = self._safe(lambda: c.journey.metrics(vid), out, f"journey.metrics({vid})")
        if metrics is not None and getattr(metrics, "finished", False):
            journey_time = metrics.journey_time_s
        return emergency_event_from_agent(
            vehicle, inter, requests, t, detected_sim_time_s=self._detected_at.get(vid),
            route=self._routes.get(vid), journey_time_s=journey_time)

    def _captured_to_actions(self, requests: List[Dict[str, Any]], t: float, out: AgentOutput) -> List[SignalAction]:
        actions: List[SignalAction] = []
        for call in self._gate.captured:
            req = next((r for r in requests if r.get("tls_id") == call.tls_id), None)
            try:
                live = self._ctx.coordinator.live_state(call.tls_id)
                actions.append(signal_action_from_priority_call(
                    call.tls_id, call.seconds, live, req, (req or {}).get("vehicle_id"), t))
            except Exception as exc:
                out.errors.append(f"could not convert priority call for {call.tls_id}: {exc}")
        self._gate.captured.clear()
        return actions

    def _shutdown(self) -> None:
        self._c = None
        self._gate = None


# --------------------------------------------------------------------------- #
# ParkSense
# --------------------------------------------------------------------------- #
class ParkSenseAdapter(AgentAdapter):
    """Feeds ParkSense real parking-area occupancy from the shared simulation and reads its outputs."""

    name = AgentName.PARK_SENSE

    def __init__(self, agent_factory: Optional[Callable[[Any], Any]] = None, recommendation_interval_s: float = 30.0) -> None:
        super().__init__()
        self._factory = agent_factory
        self.agent: Any = None
        self._zone_lanes: Dict[str, str] = {}
        self._zone_xy: Dict[str, List[float]] = {}
        self._previous: Optional[ParkingState] = None
        self._alerted: Set[Any] = set()
        self._last_poll_s: Optional[float] = None
        self._interval = 5
        self._rec_interval = recommendation_interval_s
        self._last_rec_s = -1e9
        self._last_best: Optional[str] = None
        self._conn: Any = None
        self._cfg: Optional[OrchestratorConfig] = None
        self._destination: Any = None
        self._destinations: Dict[str, Any] = {}
        self._network: Dict[str, Any] = {}
        self._monitor_event_cursor = 0

    def _initialize(self, ctx: AgentContext) -> None:
        self._cfg = ctx.config
        self._interval = ctx.config.simulation.parking_interval_s
        if self._factory is not None:
            self.agent = self._factory(ctx)
        else:
            from backend.agents.park_sense.agent import ParkSenseAgent  # lazy

            path = ctx.config.resolved_zones_file()
            try:
                self.agent = ParkSenseAgent(zones_path=path)
            except Exception as exc:
                raise AgentInitializationError(
                    f"ParkSense could not load the zones file {path}: {exc}. "
                    f"Build it with: python simulation/orchestrator/build_scenario.py") from exc
        self._conn = ctx.coordinator.connection
        self._destination = self._load_destination(ctx)
        from .network import load_network_from_sumocfg

        try:
            self._network = load_network_from_sumocfg(
                ctx.config.simulation.resolved_sumocfg(), ctx.config.resolved_zones_file())
            self._destinations = self._network.get("destination") or {}
        except (OSError, ValueError, ET.ParseError) as exc:
            logger.warning("ParkSense SUMO route geometry unavailable: %s", exc)
            self._network = {}
            self._destinations = self._load_destinations(ctx)
        zones = list(self.agent.zones)
        self._zone_lanes = {z.zone_id: z.lane for z in zones}
        self._zone_xy = {z.zone_id: [z.x, z.y] for z in zones}
        # Every zone must exist in the running simulation: never guess IDs.
        areas = set(self._conn.parkingarea.getIDList())
        lanes = set(self._conn.lane.getIDList())
        missing = [z.zone_id for z in zones if z.zone_id not in areas]
        bad_lanes = [z.zone_id for z in zones if z.lane and z.lane not in lanes]
        if missing or bad_lanes:
            raise AgentInitializationError(
                f"ParkSense zones do not match the simulation network: parking areas missing {missing}, "
                f"lanes missing {bad_lanes}. Regenerate with simulation/orchestrator/build_scenario.py.")

    def _load_destination(self, ctx: AgentContext) -> Any:
        """The destination as {"x","y","name"} from the shared zones file.

        ParkSense resolves a destination *name* (e.g. "hospital") from its own default zones file, which
        belongs to a different map; passing coordinates keeps distances on the shared network."""
        if self._factory is not None:
            return ctx.config.parking_destination
        import json

        path = ctx.config.resolved_zones_file()
        try:
            dests = json.loads(path.read_text(encoding="utf-8")).get("destinations", {})
            d = dests[ctx.config.parking_destination]
            return {"x": float(d["x"]), "y": float(d["y"]), "name": d.get("name", ctx.config.parking_destination)}
        except Exception as exc:
            raise AgentInitializationError(
                f"destination {ctx.config.parking_destination!r} not found in {path}: {exc}") from exc

    @staticmethod
    def _load_destinations(ctx: AgentContext) -> Dict[str, Any]:
        if not ctx.config.resolved_zones_file().exists():
            return {}
        import json

        data = json.loads(ctx.config.resolved_zones_file().read_text(encoding="utf-8"))
        return data.get("destinations", {}) if isinstance(data, dict) else {}

    def _poll(self, sim_time_s: float) -> AgentOutput:
        if self._last_poll_s is not None and sim_time_s - self._last_poll_s < self._interval - 1e-9:
            self._did_work = False
            return AgentOutput()
        self._did_work = True
        self._last_poll_s = sim_time_s
        cfg = self._cfg
        for zone_id in self._zone_lanes:
            self.agent.monitor.sync_zone(zone_id, list(self._conn.parkingarea.getVehicleIDs(zone_id)), sim_time_s)
        now = cfg.sim_clock_start + timedelta(seconds=sim_time_s)
        dest = self._destination
        analytics = self.agent.get_parking_analytics(dest, now=now, include_predictions=False)
        zone_count = len(self._zone_lanes)
        recs_raw = self.agent.recommend_parking(
            dest, top_n=zone_count, now=now, include_predictions=False)
        state = parking_state_from_agent(analytics, self._zone_lanes, sim_time_s)
        high = cfg.decision.parking_high_occupancy_pct
        recs = parking_recommendations_from_agent(recs_raw, self._zone_lanes, self._zone_xy, high, state)
        state.recommendations = recs
        events = parking_events_from_states(self._previous, state, high, self._alerted)
        monitor_events = self.agent.monitor.events
        if self._monitor_event_cursor > len(monitor_events):
            self._monitor_event_cursor = 0
        for item in monitor_events[self._monitor_event_cursor:]:
            event_type = {
                "ENTRY": EventType.PARKING_VEHICLE_ENTERED,
                "EXIT": EventType.PARKING_VEHICLE_LEFT,
            }.get(item.get("event"))
            if event_type is None:
                continue
            events.append(OrchestratorEvent(
                event_type=event_type, source_agent=self.name, priority=EventPriority.P3_PARKING,
                sim_time_s=float(item["time"]),
                dedupe_key=f"parking:{item['event']}:{item['zone_id']}:{item['vehicle_id']}:{item['time']:g}",
                payload={"zone_id": item["zone_id"], "vehicle_id": item["vehicle_id"]}))
        self._monitor_event_cursor = len(monitor_events)
        self._previous = state
        out = AgentOutput(parking=state, events=events, raw={"analytics": analytics, "recommendation": recs_raw})
        best = recs[0].zone_id if recs else None
        if recs and (events or best != self._last_best or sim_time_s - self._last_rec_s >= self._rec_interval):
            self._last_best, self._last_rec_s = best, sim_time_s
            events.append(OrchestratorEvent(
                event_type=EventType.PARKING_RECOMMENDATION_GENERATED, source_agent=self.name,
                priority=EventPriority.P3_PARKING, sim_time_s=sim_time_s,
                dedupe_key=f"parking-recommendation:{best}:{sim_time_s:g}",
                payload={"zone_id": best, "name": recs[0].name, "reason": recs[0].reason}))
            out.recommendations.append(AgentRecommendation(
                agent=self.name, sim_time_s=sim_time_s, parking=recs[:3],
                summary=f"recommend {recs[0].name} ({recs[0].zone_id})"))
        out.events = events
        return out

    def recommendations_for_snapshot(
        self,
        state: Optional[ParkingState],
        traffic: Optional[TrafficState],
        destination_id: Optional[str] = None,
        origin_junction: Optional[str] = None,
    ) -> List[Any]:
        """Re-rank the last shared-state occupancy snapshot without reading TraCI or a predictor."""
        if state is None:
            return []
        from backend.agents.park_sense import recommendation_engine
        from backend.agents.park_sense.schemas import ZoneStatus
        from .network import parking_route_data

        destination = self._destination
        if destination_id:
            destination = self._destinations.get(destination_id)
            if destination is None:
                raise ValueError(f"unknown parking destination {destination_id!r}")

        occupied = {zone.zone_id: zone.occupied for zone in state.zones}
        statuses = [
            ZoneStatus.build(zone, occupied[zone.zone_id])
            for zone in self.agent.zones
            if zone.zone_id in occupied
        ]
        route_data = None
        if origin_junction and self._network:
            route_data = parking_route_data(
                self._network, origin_junction, traffic.edge_levels if traffic else None)
        raw = recommendation_engine.recommend_parking(
            list(self.agent.zones), statuses, None, destination,
            top_n=max(1, len(self.agent.zones)), route_data=route_data)
        return parking_recommendations_from_agent(
            raw, self._zone_lanes, self._zone_xy,
            self._cfg.decision.parking_high_occupancy_pct if self._cfg else 80.0,
            state)
