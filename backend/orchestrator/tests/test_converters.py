"""Converters on REAL recorded agent outputs (docs/traffic_mind/examples) and a real ParkSense agent."""

import pytest

from backend.orchestrator import converters as cv
from backend.orchestrator.exceptions import SchemaConversionError
from backend.orchestrator.schemas import ActionKind, EmergencyPhase, EventType, SignalLiveState

from .conftest import RecordedTrafficMind


@pytest.fixture
def tm():
    return RecordedTrafficMind()


def test_traffic_state_from_real_trafficmind_outputs(tm):
    s = cv.traffic_state_from_agent(tm.status, tm.congestion, tm.prediction)
    assert len(s.junctions) == 9 and s.forecast_method == "ml" and s.congested_junctions
    assert s.edge_junction and s.junction("A1").level == "HIGH" and s.junction("A1").phase_remaining_s is not None
    assert s.edge_levels["A0A1"] == "LOW"
    assert s.edge_density_veh_per_km["A0A1"] == 16.978
    assert s.edge_occupancy_pct["A0A1"] == 8.489


def test_persistence_forecast_is_not_treated_as_a_prediction(tm):
    pred = dict(tm.prediction, method="persistence")
    s = cv.traffic_state_from_agent(tm.status, tm.congestion, pred)
    assert all(j.predicted_level is None for j in s.junctions)
    assert not [e for e in cv.traffic_events_from_agent(tm.congestion, pred, 10) if e.event_type == EventType.TRAFFIC_PREDICTION_ALERT]


def test_agent_error_envelope_is_a_conversion_error(tm):
    with pytest.raises(SchemaConversionError):
        cv.traffic_state_from_agent({"status": "error", "code": "X", "message": "y"}, tm.congestion)
    with pytest.raises(SchemaConversionError):
        cv.traffic_state_from_agent({"network": {}}, tm.congestion)


def test_signal_actions_translate_stages_to_sumo_phase_indices(tm):
    acts = cv.signal_actions_from_traffic_mind(tm.advice, tm.status, lambda j: {1: 0, 2: 3}, 100.0)
    plans = [a for a in acts if a.kind == ActionKind.APPLY_GREEN_PLAN]
    assert plans and all(set(a.green_plan) == {0, 3} for a in plans)
    a1 = next(a for a in plans if a.tls_id == "A1")
    assert a1.green_plan == {0: 20.0, 3: 40.0} and a1.urgency == "high"
    assert any(a.kind == ActionKind.END_GREEN_EARLY for a in acts)


def test_recommendation_without_safety_validation_is_skipped(tm):
    advice = {"status": "ok", "recommendations": [dict(tm.advice["recommendations"][1], safety={"validated": False, "rules_checked": []})]}
    assert cv.signal_actions_from_traffic_mind(advice, tm.status, lambda j: {1: 0, 2: 3}, 0) == []


def test_priority_call_kind_follows_the_live_phase():
    live = SignalLiveState(tls_id="A1", sim_time_s=5, phase_index=0, remaining_s=10)
    up = cv.signal_action_from_priority_call("A1", 18.0, live, {"state": "GRANTED_EXTENDING", "request_id": "r"}, "amb_1", 5)
    down = cv.signal_action_from_priority_call("A1", 4.0, live, {"state": "GRANTED_TRUNCATING"}, "amb_1", 5)
    back = cv.signal_action_from_priority_call("A1", 30.0, live, {"state": "RESTORED"}, "amb_1", 5)
    assert (up.kind, down.kind, back.kind) == (ActionKind.EXTEND_GREEN, ActionKind.TRUNCATE_GREEN, ActionKind.RESTORE_PHASE)


def test_emergency_event_phases():
    veh = {"vehicle_id": "amb_1", "status": "EN_ROUTE", "speed_mps": 10.0, "road_id": "e1"}
    inter = {"upcoming": [{"tls_id": "B1", "distance_m": 300, "eta_s": 25}], "next_intersection": {"tls_id": "A1", "distance_m": 100, "eta_s": 9}}
    e = cv.emergency_event_from_agent(veh, inter, [], 50)
    assert e.phase == EmergencyPhase.EN_ROUTE and e.upcoming_tls == ["A1", "B1"] and e.upcoming_eta_s["A1"] == 9
    e2 = cv.emergency_event_from_agent(veh, inter, [{"vehicle_id": "amb_1", "tls_id": "A1", "state": "GRANTED_TRUNCATING"}], 50)
    assert e2.phase == EmergencyPhase.PRIORITY_ACTIVE and e2.active_priority_tls == ["A1"]
    assert cv.emergency_event_from_agent(dict(veh, status="ARRIVED"), None, [], 60).phase == EmergencyPhase.ARRIVED


def test_priority_request_events_are_emitted_once():
    seen = set()
    reqs = [{"request_id": "r1", "vehicle_id": "amb_1", "tls_id": "A1", "state": "GRANTED_TRUNCATING"}]
    assert [e.event_type for e in cv.emergency_events_for_requests(reqs, seen, 1)] == [EventType.SIGNAL_PRIORITY_REQUEST]
    assert cv.emergency_events_for_requests(reqs, seen, 2) == []
    reqs[0]["state"] = "RESTORED"
    assert [e.event_type for e in cv.emergency_events_for_requests(reqs, seen, 3)] == [EventType.PRIORITY_RELEASED]


def test_parking_conversion_from_the_real_parksense_agent():
    from backend.agents.park_sense.agent import ParkSenseAgent
    from backend.orchestrator.config import SCENARIO_DIR
    agent = ParkSenseAgent(zones_path=SCENARIO_DIR / "zones.json")
    agent.update_occupancy({"PA_A": 5, "PA_B": 11})
    lanes = {z.zone_id: z.lane for z in agent.zones}
    xy = {z.zone_id: [z.x, z.y] for z in agent.zones}
    an = agent.get_parking_analytics({"x": 1000.0, "y": 500.0, "name": "City Hospital"})
    st = cv.parking_state_from_agent(an, lanes, 100.0)
    assert st.total_occupied == 16 and st.zone("PA_B").occupancy_pct == 91.7 and st.zone("PA_B").edge_id == "A1B1"
    recs = cv.parking_recommendations_from_agent(agent.recommend_parking({"x": 1000.0, "y": 500.0, "name": "City Hospital"}, 5), lanes, xy, 80.0, st)
    assert recs[0].rank == 1 and all(r.destination == "City Hospital" for r in recs)
    ev = cv.parking_events_from_states(None, st, 80.0, set())
    assert {e.payload["zone_id"] for e in ev if e.event_type == EventType.PARKING_DEMAND_ALERT} >= {"PA_A", "PA_B"}
    st2 = st.model_copy(deep=True); st2.zones[0].occupied -= 1
    assert any(e.event_type == EventType.PARKING_OCCUPANCY_CHANGE for e in cv.parking_events_from_states(st, st2, 80.0, set()))
