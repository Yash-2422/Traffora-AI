"""Orchestrator workflow tests on the fake SUMO world.

Agents used: TrafficMind adapter on REAL recorded TrafficMind outputs, ParkSense adapter on the REAL
ParkSense agent (fed parking-area occupancy from the fake world), GreenCorridor adapter on scripted
stand-ins that write through the REAL gate. Real SUMO runs are in test_simulation_coordinator.py /
the e2e test at the bottom (skipped without SUMO)."""

import json
from types import SimpleNamespace

import pytest

from backend.orchestrator.adapters import GreenCorridorAdapter, ParkSenseAdapter, TrafficMindAdapter
from backend.orchestrator.agent_registry import AgentRegistry
from backend.orchestrator.config import OrchestratorConfig
from backend.orchestrator.contract import city_state as dashboard_city_state
from backend.orchestrator.exceptions import SimulationNotRunningError
from backend.orchestrator.orchestrator import Orchestrator
from backend.orchestrator.schemas import (AgentHealth, AgentName, ControlMode, DecisionStatus, EmergencyPhase, EventType)
from backend.orchestrator.simulation_coordinator import SimulationCoordinator

from .conftest import FakeWorld, RecordedTrafficMind


class _D:
    def __init__(self, d): self._d = d
    def to_dict(self): return self._d


def make_gc(world, appear=10, arrive=40, propose_at=10):
    """Scripted GreenCorridor components. The priority stand-in writes through the gate like the real one."""
    def factory(gate):
        state = {"seen": False}
        req = SimpleNamespace(request_id="req-1", vehicle_id="amb_1", tls_id="A1", state=SimpleNamespace(value="GRANTED_TRUNCATING"),
                              to_dict=lambda: {"request_id": "req-1", "vehicle_id": "amb_1", "tls_id": "A1", "eta_s": 15.0,
                                               "state": req.state.value, "current_phase_index": 0, "actions": [{"reason": "truncate conflicting green"}]})
        def update(vid):
            t = world.time
            if t >= arrive:
                return {"success": True, "data": {"active_requests": []}}
            if t == propose_at:
                gate.trafficlight.setPhaseDuration("A1", 4.0)
                priority._requests["A1"] = req
            return {"success": True, "data": {"active_requests": [req.to_dict()]}}
        priority = SimpleNamespace(update=update, _requests={}, _restore=lambda r, reason: None)
        def det_update():
            if world.time == appear: return {"new": ["amb_1"], "arrived": []}
            if world.time == arrive: return {"new": [], "arrived": ["amb_1"]}
            return {"new": [], "arrived": []}
        def get_state(v):
            arrived = world.time >= arrive
            return _D({"vehicle_id": v, "status": "ARRIVED" if arrived else "EN_ROUTE", "road_id": "left1A1", "speed_mps": 0.0 if arrived else 12.0,
                       "destination_edge": "C1right1", "route_edges": ["left1A1", "A1B1", "B1C1", "C1right1"]})
        detector = SimpleNamespace(update=det_update, get_state=get_state,
                                   known_vehicle_ids=lambda: ["amb_1"] if world.time >= appear else [])
        route = _D({"edges": ["left1A1", "A1B1", "B1C1", "C1right1"], "distance_m": 900.0, "estimated_travel_time_s": 80.0})
        planner = SimpleNamespace(plan_for_vehicle=lambda v, apply=False: route,
                                  check_route=lambda v: _D({"vehicle_id": v, "needs_recalculation": False}))
        monitor = SimpleNamespace(status=lambda v: _D({"upcoming": [{"tls_id": "A1", "distance_m": 200.0, "eta_s": 15.0},
                                                                    {"tls_id": "B1", "distance_m": 450.0, "eta_s": 40.0}],
                                                        "next_intersection": {"tls_id": "A1", "distance_m": 200.0, "eta_s": 15.0},
                                                        "current_intersection": None}))
        journey = SimpleNamespace(update=lambda v: None,
                                  metrics=lambda v: SimpleNamespace(finished=world.time >= arrive, journey_time_s=world.time - appear))
        return SimpleNamespace(detector=detector, planner=planner, monitor=monitor, priority=priority, journey=journey)
    return GreenCorridorAdapter(factory)


def full_orchestrator(world, tm=None, gc=True):
    reg = AgentRegistry()
    reg.register(TrafficMindAdapter(tm or RecordedTrafficMind(world=world)))
    if gc:
        reg.register(make_gc(world))
    reg.register(ParkSenseAdapter())
    cfg = OrchestratorConfig()
    cfg.simulation.end_time_s = 600
    world.parked["PA_A"] = [f"a{i}" for i in range(5)]
    world.parked["PA_B"] = [f"b{i}" for i in range(11)]
    return Orchestrator(cfg, ControlMode.FULL, coordinator=SimulationCoordinator(cfg.simulation, lambda s: world), registry=reg)


def run(orch, steps):
    results = [orch.run_step() for _ in range(steps)]
    return results


def test_run_step_requires_initialize():
    with pytest.raises(SimulationNotRunningError):
        Orchestrator(OrchestratorConfig(), coordinator=SimulationCoordinator(sim_factory=lambda s: FakeWorld())).run_step()


def test_parksense_uses_live_occupancy_and_routes_without_forecasts():
    world = FakeWorld()
    orchestrator = full_orchestrator(world, gc=False)
    orchestrator.initialize()
    run(orchestrator, 1)

    parking = orchestrator.get_city_state().parking
    assert parking is not None
    assert parking.total_occupied == 16
    assert parking.zone("PA_A").current_demand_level is not None
    assert parking.zone("PA_A").demand_level is None
    assert all(recommendation.eta_seconds is None for recommendation in parking.recommendations)
    assert any(event.event_type == EventType.PARKING_VEHICLE_ENTERED
               for event in orchestrator.events.history(limit=100))

    adapter = orchestrator.registry.get(AgentName.PARK_SENSE)
    recommendations = adapter.recommendations_for_snapshot(parking, orchestrator.get_city_state().traffic,
                                                            "hospital", "A1")
    assert recommendations and recommendations[0].route_edges
    assert recommendations[0].route_distance_m is not None
    assert recommendations[0].eta_seconds is None


def test_signal_history_records_observed_phase_transitions_only():
    world = FakeWorld()
    cfg = OrchestratorConfig()
    orchestrator = Orchestrator(
        cfg,
        coordinator=SimulationCoordinator(cfg.simulation, lambda settings: world),
        registry=AgentRegistry(),
    )
    orchestrator.initialize()

    orchestrator._audit_greens(0.0)
    initial_count = len(orchestrator.signal_history)
    assert initial_count > 0
    assert any(item["tls_id"] == "A1" and item["phase_kind"] == "green"
               for item in orchestrator.signal_history)

    orchestrator._audit_greens(0.0)
    assert len(orchestrator.signal_history) == initial_count

    world.phase["A1"] = 1
    orchestrator._audit_greens(1.0)
    a1_history = [item for item in orchestrator.signal_history if item["tls_id"] == "A1"]
    assert [(item["phase_index"], item["phase_kind"]) for item in a1_history] == [
        (0, "green"), (1, "yellow")]
    dashboard_state = dashboard_city_state(
        orchestrator.state.city_state(), None, orchestrator.signal_snapshot, orchestrator.signal_history)
    assert dashboard_state["signal_history"] == orchestrator.signal_history


def test_all_three_agents_coordinate_end_to_end():
    w = FakeWorld()
    o = full_orchestrator(w)
    status = o.initialize()
    assert {k: v["available"] for k, v in status["agents"].items()} == {"traffic_mind": True, "green_corridor": True, "park_sense": True}
    results = run(o, 75)
    city = o.get_city_state()
    decisions = o.state.decisions(500)
    types = {e.event_type for e in o.events.history(limit=500)}
    # each agent produced real, converted output
    assert city.traffic is not None and city.parking is not None
    assert {EventType.EMERGENCY_DETECTED, EventType.SIGNAL_PRIORITY_REQUEST, EventType.PARKING_DEMAND_ALERT,
            EventType.TRAFFIC_CONGESTION, EventType.EMERGENCY_CLEARED} <= types
    # P1 decision: the truncation was proposed, validated, applied
    p1 = [d for d in decisions if d.governing_rule == "P1_EMERGENCY"]
    assert p1 and any(a.status == DecisionStatus.APPLIED and a.vehicle_id == "amb_1" for d in p1 for a in d.signal_actions)
    assert ("setPhaseDuration", "A1", 4.0) in w.calls
    # emergency beat ordinary traffic on the junctions it holds
    conflicts = [c for d in decisions for c in d.conflicts if c.conflict_type == "EMERGENCY_VS_TRAFFIC"]
    assert {c.entity for c in conflicts} >= {"A1", "B1"}
    for d in decisions:
        if 11 <= d.sim_time_s <= 40:
            assert not any(a.tls_id in ("A1", "B1") and a.kind.value == "APPLY_GREEN_PLAN" and a.status == DecisionStatus.APPLIED
                           for a in d.signal_actions)
    # the validator rejected an unsafe TrafficMind suggestion (END_GREEN_EARLY after ~1 s of green)
    assert any(a.status == DecisionStatus.REJECTED and a.validation.outcome.value == "REJECT" for d in decisions for a in d.signal_actions)
    # parking: alternative recommended, and a zone on the emergency route was deferred
    parking = [d for d in decisions if d.parking_recommendations]
    assert parking
    route = {"left1A1", "A1B1", "B1C1", "C1right1"}
    for d in parking:       # while an ambulance is active, no advisory parking zone lies on its route
        if d.emergency_active:
            assert all(r.edge_id not in route for r in d.parking_recommendations if r.status == DecisionStatus.ADVISORY)
    assert any(r.is_alternative for d in parking for r in d.parking_recommendations)   # nearest zone is busy -> alternative
    # emergency ends, normal optimisation resumes
    assert [e.phase for e in o.state.emergencies()] == [EmergencyPhase.ARRIVED]
    assert not city.emergency_active
    m = o.metrics.snapshot()
    assert m.decisions_accepted > 0 and m.decisions_rejected > 0 and m.orchestrator_latency_ms_avg is not None
    assert m.avg_vehicle_waiting_time_s == 4.0 and m.parking_search_time_s is None
    assert m.agent_availability_pct["traffic_mind"] >= 50
    o.shutdown()


def test_every_traffic_light_write_belongs_to_an_applied_validated_action():
    w = FakeWorld()
    o = full_orchestrator(w)
    o.initialize()
    run(o, 75)
    applied = {a.tls_id for d in o.state.decisions(500) for a in d.signal_actions if a.status == DecisionStatus.APPLIED}
    written = {c[1] for c in w.calls}
    assert written and written <= applied
    for d in o.state.decisions(500):
        for a in d.signal_actions:
            if a.status == DecisionStatus.APPLIED:
                assert a.validation.outcome.value == "ACCEPT"


def test_priority_response_time_is_measured_from_request_to_first_applied_action():
    w = FakeWorld()
    o = full_orchestrator(w)
    o.initialize(); run(o, 45)
    assert o.metrics.snapshot().emergency_priority_response_time_s == 0.0   # applied in the same step as the request


def test_decisions_are_json_serialisable_and_explain_themselves():
    w = FakeWorld()
    o = full_orchestrator(w)
    o.initialize(); run(o, 30)
    d = o.state.latest_decision()
    blob = json.dumps(d.model_dump(mode="json"))
    assert d.reasons and "governing_rule" in blob
    json.dumps(o.get_city_state().model_dump(mode="json"))
    json.dumps(o.get_system_status())


def test_failing_agent_does_not_stop_the_orchestrator():
    w = FakeWorld()
    tm = RecordedTrafficMind(world=w)
    o = full_orchestrator(w, tm)
    o.initialize()
    tm.get_traffic_status = lambda snapshot=None: {"status": "error", "code": "SIMULATION_CONNECTION", "message": "x"}
    res = run(o, 30)
    assert o.get_city_state().agents["traffic_mind"].health == AgentHealth.DEGRADED
    assert o.get_city_state().agents["park_sense"].available       # others unaffected
    assert any(r.errors for r in res) and not res[-1].finished


def test_agent_initialisation_failure_leaves_the_rest_running():
    w = FakeWorld()
    o = full_orchestrator(w, gc=False)
    class Broken(ParkSenseAdapter):
        def _initialize(self, ctx): raise RuntimeError("zones file missing")
    o.registry.register(Broken(), replace=True)
    s = o.initialize()
    assert s["agents"]["park_sense"]["available"] is False and s["agents"]["traffic_mind"]["available"]
    run(o, 10)


def test_fixed_time_mode_changes_nothing_but_still_measures():
    w = FakeWorld()
    cfg = OrchestratorConfig()
    o = Orchestrator(cfg, ControlMode.FIXED_TIME, coordinator=SimulationCoordinator(cfg.simulation, lambda s: w))
    o.initialize(); run(o, 30)
    assert w.calls == [] and o.state.latest_decision() is None
    assert o.metrics.snapshot().avg_vehicle_waiting_time_s == 4.0


def test_traffic_mind_only_mode_applies_validated_plans_and_syncs_the_advisor():
    w = FakeWorld()
    tm = RecordedTrafficMind(world=w)
    reg = AgentRegistry(); reg.register(TrafficMindAdapter(tm))
    cfg = OrchestratorConfig()
    o = Orchestrator(cfg, ControlMode.TRAFFIC_MIND_ONLY, coordinator=SimulationCoordinator(cfg.simulation, lambda s: w), registry=reg)
    o.initialize(); run(o, 3)
    assert any(c[0] == "setProgramLogic" for c in w.calls)
    assert tm.applied_plans and tm.applied_plans[0][1] in ({1: 20.0, 2: 40.0}, {1: 40.0, 2: 20.0})


def test_start_runs_to_the_end_of_the_simulation_and_shutdown_is_repeatable():
    w = FakeWorld(end_time=30)
    cfg = OrchestratorConfig()
    o = Orchestrator(cfg, ControlMode.FIXED_TIME, coordinator=SimulationCoordinator(cfg.simulation, lambda s: w))
    m = o.start()
    assert m.steps >= 29 and o.coordinator.has_ended
    o.shutdown(); o.shutdown()
    assert not w.running and not o.get_city_state().simulation_running


def test_lost_sumo_connection_ends_the_run_cleanly():
    w = FakeWorld(); w.fail_on_step = 5
    cfg = OrchestratorConfig()
    o = Orchestrator(cfg, ControlMode.FIXED_TIME, coordinator=SimulationCoordinator(cfg.simulation, lambda s: w))
    o.initialize()
    res = run(o, 8)
    assert any(r.finished for r in res) and any(r.errors for r in res)
    o.shutdown()


def test_stop_request_ends_start_loop():
    w = FakeWorld()
    cfg = OrchestratorConfig()
    o = Orchestrator(cfg, ControlMode.FIXED_TIME, coordinator=SimulationCoordinator(cfg.simulation, lambda s: w))
    o.initialize()
    o.start(max_steps=7)
    assert o.coordinator.sim_time_s == 7.0


# ---- service layer ----------------------------------------------------------------------------------
def test_service_exposes_json_ready_methods():
    from backend.orchestrator.service import OrchestratorService
    w = FakeWorld()
    svc = OrchestratorService(OrchestratorConfig(), ControlMode.FULL, orchestrator_factory=lambda: full_orchestrator(w))
    assert svc.get_status()["initialized"] is False
    assert svc.start_simulation()["started"] is True
    svc.stop_simulation()
    for call in (svc.get_status, svc.get_city_state, svc.get_agent_status, svc.get_decisions, svc.get_emergency_events,
                 svc.get_traffic_analytics, svc.get_parking_analytics, svc.get_metrics):
        json.dumps(call())
    json.dumps(svc.get_latest_decision())
    assert svc.get_agent_status("traffic_mind")["agent"] == "traffic_mind"


def test_service_returns_destination_specific_routes_from_shared_snapshot():
    from backend.orchestrator.service import OrchestratorService
    world = FakeWorld()
    orchestrator = full_orchestrator(world, gc=False)
    orchestrator.initialize()
    run(orchestrator, 1)
    service = OrchestratorService(OrchestratorConfig(), ControlMode.FULL)
    service._orch = orchestrator

    response = service.get_parking_analytics(destination_id="hospital", origin_junction="A1")

    recommendations = response["parking"]["recommendations"]
    assert recommendations and recommendations[0]["route_edges"]
    assert recommendations[0]["eta_seconds"] is None
    assert recommendations[0]["route_distance_m"] is not None
    json.dumps(response)

    orchestrator.shutdown()
    stopped_response = service.get_parking_analytics(destination_id="hospital", origin_junction="A1")
    assert stopped_response["parking"]["timestamp_s"] == response["parking"]["timestamp_s"]
    assert stopped_response["parking"]["recommendations"]


def test_dashboard_contract_shapes_and_safety_counter():
    """The JSON the dashboard consumes: lists where it expects lists, null where nothing is measured."""
    from backend.orchestrator.service import OrchestratorService
    w = FakeWorld()
    svc = OrchestratorService(OrchestratorConfig(), ControlMode.FULL, orchestrator_factory=lambda: full_orchestrator(w))
    out = svc.step_simulation(40)
    assert out["decisions"] and all(d["priority"] in (1, 2, 3) for d in out["decisions"])
    svc.stop_simulation()
    agents = svc.get_agent_status()
    assert isinstance(agents, list) and {a["agent"] for a in agents} == {"traffic_mind", "green_corridor", "park_sense"}
    decs = svc.get_decisions(50)
    assert [d["timestamp_s"] for d in decs] == sorted((d["timestamp_s"] for d in decs), reverse=True)   # newest first
    p1 = [d for d in decs if d["decision_type"] == "EMERGENCY_PRIORITY"]
    assert p1 and any(d["applied"] and d["validation"]["status"] == "VALID" for d in p1)
    m = svc.get_metrics()
    assert m["safety"]["applied_without_valid_validation"] == 0 and m["safety"]["applied_actions"] >= 1
    assert isinstance(m["agent_availability_pct"], float) and m["parking_search_time_s"] is None
    mixed = svc.get_emergency_events()
    assert any("vehicle_id" in x for x in mixed) and any("event_type" in x for x in mixed)
    city = svc.get_city_state()
    assert city["emergency_vehicles"] and city["signals"]
    assert city["traffic"]["edge_levels"] and city["traffic"]["edge_density_veh_per_km"]
    json.dumps(city)


# ---- real SUMO, all three real agents (skipped when SUMO / traci are not installed) -----------------------
from .test_simulation_coordinator import needs_sumo  # noqa: E402


@needs_sumo
def test_real_sumo_full_system_ambulance_gets_priority_through_validated_decisions():
    """Actual project scenario: shared SUMO session, real TrafficMind / GreenCorridor / ParkSense."""
    cfg = OrchestratorConfig()
    cfg.simulation.end_time_s = 1900          # ambulance departs at 1500 s in the generated scenario
    o = Orchestrator(cfg, ControlMode.FULL)
    try:
        o.initialize()
        assert all(a["available"] for a in o.get_system_status()["agents"].values()), o.get_system_status()["agents"]
        o.start()
        decisions = o.state.decisions(500)
        applied = [a for d in decisions for a in d.signal_actions if a.status == DecisionStatus.APPLIED]
        assert all(a.validation.outcome.value == "ACCEPT" for a in applied)        # nothing unvalidated reached SUMO
        types = {e.event_type for e in o.events.history(limit=1000)}
        assert EventType.EMERGENCY_DETECTED in types and EventType.PARKING_OCCUPANCY_CHANGE in types
        m = o.metrics.snapshot()
        assert m.emergency_travel_time_s is not None and m.avg_vehicle_waiting_time_s is not None
    finally:
        o.shutdown()


def test_green_audit_measures_completed_greens_and_flags_overruns():
    from backend.orchestrator.metrics import GreenAudit
    a = GreenAudit()
    for t, el in enumerate([0, 1, 2, 3, 4]):
        a.observe(float(t), "A1", 0, float(el), "green", False)
    a.observe(5.0, "A1", 1, 0.0, "yellow", False)          # green ended after ~5 s
    for t, el in enumerate(range(0, 70)):
        a.observe(10.0 + t, "B1", 0, float(el), "green", t > 10)
    a.observe(90.0, "B1", 1, 0.0, "yellow", False)
    s = a.summary(45.0, 60.0)
    assert s["greens_measured"] == 2
    assert [r["tls_id"] for r in s["over_emergency_cap"]] == ["B1"]
    assert s["max_green_normal_s"] == 5.0


def test_network_topology_comes_from_the_scenario_net_file():
    from backend.orchestrator.service import OrchestratorService
    n = OrchestratorService().get_network()
    assert "not latitude/longitude" in n["coordinate_system"]
    assert sum(1 for j in n["junctions"] if j["traffic_light"]) == 9
    assert {z["zone_id"] for z in n["parking_zones"]} == {"PA_A", "PA_B", "PA_C", "PA_D", "PA_E"}
    assert all(e["shape"] for e in n["edges"])