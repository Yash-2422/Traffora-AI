from backend.orchestrator.config import DecisionConfig
from backend.orchestrator.decision_engine import DecisionEngine
from backend.orchestrator.schemas import (ActionKind, ActionPurpose, AgentName, AgentRecommendation, CityState, DecisionStatus,
                                          EmergencyEvent, EventPriority, JunctionTrafficState, ParkingRecommendation,
                                          SignalAction, TrafficState)


def traffic_action(tls="A1", urgency="high", kind=ActionKind.APPLY_GREEN_PLAN, moved=20.0, t=100.0):
    return SignalAction(tls_id=tls, kind=kind, purpose=ActionPurpose.TRAFFIC_OPTIMIZATION, source_agent=AgentName.TRAFFIC_MIND,
                        priority=EventPriority.P2_TRAFFIC, created_sim_time_s=t, urgency=urgency,
                        duration_s=None if kind == ActionKind.APPLY_GREEN_PLAN else 10.0,
                        green_plan={0: 20.0, 3: 40.0} if kind == ActionKind.APPLY_GREEN_PLAN else {},
                        reason=f"busy (total green moved: {moved:g} s)")


def emergency_action(tls="A1", eta=8.0, t=100.0):
    return SignalAction(tls_id=tls, kind=ActionKind.TRUNCATE_GREEN, purpose=ActionPurpose.EMERGENCY_PRIORITY,
                        source_agent=AgentName.GREEN_CORRIDOR, priority=EventPriority.P1_EMERGENCY, created_sim_time_s=t,
                        duration_s=4.0, vehicle_id="amb_1", eta_s=eta)


def rec(agent, actions=(), parking=()):
    return AgentRecommendation(agent=agent, sim_time_s=100, signal_actions=list(actions), parking=list(parking))


def city(emergency=None, traffic=None):
    return CityState(sim_time_s=100, emergencies=[emergency] if emergency else [], traffic=traffic)


AMB = EmergencyEvent(vehicle_id="amb_1", sim_time_s=100, upcoming_tls=["A1", "B1", "C1"], route_edges=["left1A1", "A1B1", "B1C1"])


def test_nothing_to_decide_returns_none():
    assert DecisionEngine().decide(100, city(), []) is None


def test_traffic_action_without_emergency_is_proposed_for_validation():
    a = traffic_action()
    d = DecisionEngine().decide(100, city(), [rec(AgentName.TRAFFIC_MIND, [a])])
    assert d.governing_rule == "P2_TRAFFIC" and a.status == DecisionStatus.PROPOSED and not d.conflicts


def test_emergency_beats_traffic_on_the_same_junction():
    t, e = traffic_action("A1"), emergency_action("A1")
    d = DecisionEngine().decide(100, city(AMB), [rec(AgentName.TRAFFIC_MIND, [t]), rec(AgentName.GREEN_CORRIDOR, [e])])
    assert d.governing_rule == "P1_EMERGENCY"
    assert e.status == DecisionStatus.PROPOSED and t.status == DecisionStatus.SUPERSEDED
    c = d.conflicts[0]
    assert c.conflict_type == "EMERGENCY_VS_TRAFFIC" and c.entity == "A1" and c.winner == "green_corridor"


def test_junctions_ahead_of_the_ambulance_are_locked_for_traffic_even_without_a_request():
    t_b1, t_c1, t_a0 = traffic_action("B1"), traffic_action("C1"), traffic_action("A0")
    DecisionEngine().decide(100, city(AMB), [rec(AgentName.TRAFFIC_MIND, [t_b1, t_c1, t_a0])])
    assert t_b1.status == DecisionStatus.SUPERSEDED            # within the next 2 intersections (A1, B1)
    assert t_c1.status == DecisionStatus.PROPOSED              # third junction ahead: still free
    assert t_a0.status == DecisionStatus.PROPOSED


def test_lock_is_held_briefly_after_the_ambulance_has_cleared_then_released():
    eng = DecisionEngine(DecisionConfig(post_release_hold_s=10))
    eng.locked_junctions(city(AMB), 100)
    a = traffic_action("A1")
    d = eng.decide(105, city(), [rec(AgentName.TRAFFIC_MIND, [a])])
    assert a.status == DecisionStatus.SUPERSEDED
    b = traffic_action("A1")
    eng.decide(120, city(), [rec(AgentName.TRAFFIC_MIND, [b])])
    assert b.status == DecisionStatus.PROPOSED               # normal optimisation resumes


def test_two_emergency_actions_for_one_junction_keep_the_earlier_eta():
    early, late = emergency_action("A1", eta=5), emergency_action("A1", eta=20)
    d = DecisionEngine().decide(100, city(AMB), [rec(AgentName.GREEN_CORRIDOR, [late, early])])
    assert early.status == DecisionStatus.PROPOSED and late.status == DecisionStatus.SUPERSEDED
    assert d.conflicts[0].rule == "P1_EARLIEST_ETA_WINS"


def test_low_urgency_and_tiny_plans_are_not_acted_on():
    low, tiny = traffic_action("A0", urgency="low"), traffic_action("A2", moved=2.0)
    DecisionEngine().decide(100, city(), [rec(AgentName.TRAFFIC_MIND, [low, tiny])])
    assert low.status == DecisionStatus.DEFERRED and tiny.status == DecisionStatus.DEFERRED


def test_cooldown_prevents_needless_switching():
    eng = DecisionEngine(DecisionConfig(junction_cooldown_s=60))
    first = traffic_action("A1")
    eng.decide(100, city(), [rec(AgentName.TRAFFIC_MIND, [first])])
    eng.notify_applied(first, 100)
    again = traffic_action("A1")
    eng.decide(130, city(), [rec(AgentName.TRAFFIC_MIND, [again])])
    assert again.status == DecisionStatus.DEFERRED and "cooldown" in again.reason
    later = traffic_action("A1")
    eng.decide(170, city(), [rec(AgentName.TRAFFIC_MIND, [later])])
    assert later.status == DecisionStatus.PROPOSED


def test_plan_and_immediate_action_for_one_junction_keep_the_plan():
    plan, quick = traffic_action("A1"), traffic_action("A1", kind=ActionKind.EXTEND_GREEN)
    d = DecisionEngine().decide(100, city(), [rec(AgentName.TRAFFIC_MIND, [quick, plan])])
    assert plan.status == DecisionStatus.PROPOSED and quick.status == DecisionStatus.SUPERSEDED
    assert d.conflicts[0].conflict_type == "SAME_JUNCTION"


def pk(rank, zone, edge, **kw):
    return ParkingRecommendation(rank=rank, zone_id=zone, name=zone, available_spaces=3, distance_m=100, eta_seconds=20,
                                 demand_level="Low", score=0.9 - rank / 10, edge_id=edge, **kw)


def test_parking_never_produces_signal_actions_and_is_advisory():
    d = DecisionEngine().decide(100, city(), [rec(AgentName.PARK_SENSE, parking=[pk(1, "PA_D", "B2A2")])])
    assert d.governing_rule == "P3_PARKING" and not d.signal_actions
    assert d.parking_recommendations[0].status == DecisionStatus.ADVISORY


def test_parking_zone_on_the_emergency_route_is_deferred_and_next_zone_promoted():
    d = DecisionEngine().decide(100, city(AMB), [rec(AgentName.PARK_SENSE, parking=[pk(1, "PA_B", "A1B1"), pk(2, "PA_D", "B2A2")])])
    best = [r for r in d.parking_recommendations if r.status == DecisionStatus.ADVISORY][0]
    assert best.zone_id == "PA_D"
    assert d.conflicts[0].conflict_type == "PARKING_VS_EMERGENCY"


def test_parking_zone_behind_a_high_congestion_junction_loses_to_a_calmer_one():
    tr = TrafficState(sim_time_s=100, total_vehicles=1, halting_vehicles=0, mean_waiting_time_s=0, mean_speed_ratio=1,
                      junctions=[JunctionTrafficState(junction_id="B1", level="HIGH", score=0.8)], edge_junction={"A1B1": "B1"})
    d = DecisionEngine().decide(100, city(traffic=tr), [rec(AgentName.PARK_SENSE, parking=[pk(1, "PA_B", "A1B1"), pk(2, "PA_D", "B2A2")])])
    advisory = [r for r in d.parking_recommendations if r.status == DecisionStatus.ADVISORY]
    assert advisory[0].zone_id == "PA_D" and d.conflicts[0].conflict_type == "TRAFFIC_VS_PARKING"


def test_decisions_are_deterministic():
    def run():
        t = [traffic_action("B1"), traffic_action("A0")]
        d = DecisionEngine().decide(100, city(AMB), [rec(AgentName.TRAFFIC_MIND, t), rec(AgentName.GREEN_CORRIDOR, [emergency_action("A1")])])
        return [(a.tls_id, a.status.value) for a in d.signal_actions], [c.rule for c in d.conflicts], d.reasons
    assert run() == run()
