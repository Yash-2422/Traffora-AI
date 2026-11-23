import pytest

from backend.orchestrator.config import SafetyConfig
from backend.orchestrator.safety_validator import SafetyValidator
from backend.orchestrator.schemas import (ActionKind, ActionPurpose, AgentName, CityState, EmergencyEvent, EventPriority,
                                          SignalAction, ValidationOutcome)
from backend.orchestrator.simulation_coordinator import SimulationCoordinator

from .conftest import FakeWorld


@pytest.fixture
def prov():
    w = FakeWorld()
    c = SimulationCoordinator(sim_factory=lambda s: w)
    c.start()
    return w, c


def act(kind=ActionKind.EXTEND_GREEN, tls="A1", dur=20.0, purpose=ActionPurpose.TRAFFIC_OPTIMIZATION, plan=None, **kw):
    pr = EventPriority.P1_EMERGENCY if purpose == ActionPurpose.EMERGENCY_PRIORITY else EventPriority.P2_TRAFFIC
    src = AgentName.GREEN_CORRIDOR if purpose == ActionPurpose.EMERGENCY_PRIORITY else AgentName.TRAFFIC_MIND
    return SignalAction(tls_id=tls, kind=kind, purpose=purpose, source_agent=src, priority=pr, created_sim_time_s=0,
                        duration_s=None if plan else dur, green_plan=plan or {}, **kw)


def at(w, c, t, phase=None, remaining=None, elapsed=None):
    """Put junction A1 into a state: run to time t, then force phase/remaining."""
    w.time = float(t)
    if phase is not None:
        w.phase["A1"] = phase
    if remaining is not None:
        w.switch["A1"] = w.time + remaining
    if elapsed is not None:
        w._spent_map["A1"] = elapsed


def rules(res):
    return " ".join(res.violations)


def test_extension_of_a_running_green_is_accepted(prov):
    w, c = prov
    at(w, c, 10, 0, 8, 22)
    assert SafetyValidator(c).validate(act(dur=18.0)).outcome == ValidationOutcome.ACCEPT


def test_unknown_junction_is_rejected(prov):
    _, c = prov
    r = SafetyValidator(c).validate(act(tls="NOPE"))
    assert r.outcome == ValidationOutcome.REJECT and "KNOWN_JUNCTION" in rules(r)


def test_nothing_is_validated_when_simulation_is_not_running(prov):
    w, c = prov
    c.close()
    assert SafetyValidator(c).validate(act()).outcome == ValidationOutcome.REJECT


@pytest.mark.parametrize("phase", [1, 2, 4, 5])
def test_yellow_and_all_red_phases_are_never_altered(prov, phase):
    w, c = prov
    at(w, c, 5, phase, 2, 1)
    r = SafetyValidator(c).validate(act(dur=10.0, expected_phase_index=phase))
    assert r.outcome == ValidationOutcome.REJECT and "CLEARANCE_PROTECTED" in rules(r)


def test_stale_action_is_rejected(prov):
    w, c = prov
    at(w, c, 5, 0, 20, 10)
    r = SafetyValidator(c).validate(act(dur=25.0, expected_phase_index=3))
    assert r.outcome == ValidationOutcome.REJECT and "ACTION_FRESH" in rules(r)


def test_extension_beyond_limits_is_rejected(prov):
    w, c = prov
    at(w, c, 10, 0, 8, 22)
    assert "MAX_EXTENSION" in rules(SafetyValidator(c).validate(act(dur=40.0)))      # +32 s
    at(w, c, 10, 0, 20, 22)
    assert "MAX_GREEN" in rules(SafetyValidator(c).validate(act(dur=30.0)))          # 22+30 = 52 > 45


def test_kind_and_duration_must_agree(prov):
    w, c = prov
    at(w, c, 10, 0, 20, 10)
    assert "KIND_MATCHES_DURATION" in rules(SafetyValidator(c).validate(act(ActionKind.EXTEND_GREEN, dur=5.0)))
    assert "KIND_MATCHES_DURATION" in rules(SafetyValidator(c).validate(act(ActionKind.END_GREEN_EARLY, dur=25.0)))


def test_non_finite_or_too_small_duration_is_rejected(prov):
    w, c = prov
    at(w, c, 10, 0, 20, 10)
    a = act(dur=20.0)
    a.duration_s = float("inf")
    assert SafetyValidator(c).validate(a).outcome == ValidationOutcome.REJECT


def test_ordinary_early_end_respects_min_green_but_emergency_uses_its_own_floor(prov):
    w, c = prov
    at(w, c, 10, 0, 22, 8)   # only 8 s of green served
    r = SafetyValidator(c).validate(act(ActionKind.END_GREEN_EARLY, dur=1.0))
    assert r.outcome == ValidationOutcome.REJECT and "MIN_GREEN" in rules(r)
    at(w, c, 10, 0, 22, 16)
    assert SafetyValidator(c).validate(act(ActionKind.END_GREEN_EARLY, dur=1.0)).outcome == ValidationOutcome.ACCEPT


def _city(tls=("A1",), vid="amb_1", **kw):
    return CityState(emergencies=[EmergencyEvent(vehicle_id=vid, sim_time_s=1, upcoming_tls=list(tls),
                                                 upcoming_distance_m={t: 100.0 for t in tls}, **kw)])


def test_emergency_truncation_is_accepted_for_an_active_vehicle_on_route(prov):
    w, c = prov
    at(w, c, 12, 0, 18, 12)
    a = act(ActionKind.TRUNCATE_GREEN, dur=4.0, purpose=ActionPurpose.EMERGENCY_PRIORITY, vehicle_id="amb_1", eta_s=10)
    assert SafetyValidator(c).validate(a, _city()).outcome == ValidationOutcome.ACCEPT


@pytest.mark.parametrize("city,why", [
    (None, "EMERGENCY_CONTEXT"),
    (_city(vid="other"), "EMERGENCY_VEHICLE_ACTIVE"),
    (_city(tls=("B1",)), "EMERGENCY_ON_ROUTE"),
])
def test_invalid_emergency_requests_are_rejected(prov, city, why):
    w, c = prov
    at(w, c, 12, 0, 18, 12)
    a = act(ActionKind.TRUNCATE_GREEN, dur=4.0, purpose=ActionPurpose.EMERGENCY_PRIORITY, vehicle_id="amb_1", eta_s=10)
    r = SafetyValidator(c).validate(a, city)
    assert r.outcome == ValidationOutcome.REJECT and why in rules(r)


def test_emergency_eta_and_horizon_limits(prov):
    w, c = prov
    at(w, c, 12, 0, 18, 12)
    a = act(ActionKind.TRUNCATE_GREEN, dur=4.0, purpose=ActionPurpose.EMERGENCY_PRIORITY, vehicle_id="amb_1", eta_s=900)
    assert "EMERGENCY_ETA" in rules(SafetyValidator(c).validate(a, _city()))
    city = _city()
    city.emergencies[0].upcoming_distance_m["A1"] = 5000.0
    a.eta_s = 10
    assert "EMERGENCY_HORIZON" in rules(SafetyValidator(c).validate(a, city))


def test_emergency_truncation_below_its_floor_is_rejected(prov):
    w, c = prov
    at(w, c, 3, 0, 27, 3)    # 3 s served + 1 s = 4 s; floor 4 ok -> set floor higher
    v = SafetyValidator(c, SafetyConfig(emergency_min_green_s=10.0))
    a = act(ActionKind.TRUNCATE_GREEN, dur=1.0, purpose=ActionPurpose.EMERGENCY_PRIORITY, vehicle_id="amb_1", eta_s=5)
    assert "MIN_GREEN" in rules(v.validate(a, _city()))


def test_ordinary_optimisation_on_an_emergency_junction_is_rejected(prov):
    w, c = prov
    at(w, c, 10, 0, 8, 22)
    r = SafetyValidator(c).validate(act(dur=18.0), _city(tls=("A1",)))
    assert r.outcome == ValidationOutcome.REJECT and "EMERGENCY_LOCK_RESPECTED" in rules(r)


def test_restore_cannot_exceed_programmed_duration(prov):
    w, c = prov
    at(w, c, 10, 0, 5, 25)
    r = SafetyValidator(c).validate(act(ActionKind.RESTORE_PHASE, dur=35.0, purpose=ActionPurpose.EMERGENCY_PRIORITY,
                                        vehicle_id="amb_1"), _city(active_priority_tls=["A1"]))
    assert r.outcome == ValidationOutcome.REJECT and "RESTORE_NOT_ABOVE_PROGRAM" in rules(r)


# ---- green plans ---------------------------------------------------------------------------------
def test_valid_plan_at_cycle_start_is_accepted(prov):
    w, c = prov
    at(w, c, 2, 0, 28, 2)
    r = SafetyValidator(c).validate(act(ActionKind.APPLY_GREEN_PLAN, plan={0: 20.0, 3: 40.0}))
    assert r.outcome == ValidationOutcome.ACCEPT
    assert {"YELLOW_NOT_SHORTENED", "ALL_RED_NOT_SHORTENED", "PHASE_ORDER_UNCHANGED"} <= set(r.rules_checked)


@pytest.mark.parametrize("plan,why", [
    ({0: 20.0}, "EVERY_STAGE_SERVED"),
    ({0: 20.0, 1: 5.0, 3: 40.0}, "PLAN_PHASES_VALID"),       # phase 1 is yellow
    ({0: 10.0, 3: 40.0}, "MIN_GREEN"),
    ({0: 50.0, 3: 20.0}, "MAX_GREEN"),
    ({0: 41.0, 3: 20.0}, "MAX_CHANGE_PER_STEP"),
    ({0: 45.0, 3: 45.0}, "MAX_CYCLE"),
    ({0: float("nan"), 3: 30.0}, "PLAN_FINITE"),
])
def test_unsafe_plans_are_rejected(prov, plan, why):
    w, c = prov
    at(w, c, 2, 0, 28, 2)
    r = SafetyValidator(c, SafetyConfig(max_green_change_s=11.0) if why != "MAX_CHANGE_PER_STEP" else None).validate(
        act(ActionKind.APPLY_GREEN_PLAN, plan=plan))
    assert r.outcome == ValidationOutcome.REJECT and why in rules(r), r.message


def test_plan_outside_cycle_start_is_deferred_not_rejected(prov):
    w, c = prov
    at(w, c, 20, 0, 10, 20)
    r = SafetyValidator(c).validate(act(ActionKind.APPLY_GREEN_PLAN, plan={0: 20.0, 3: 40.0}))
    assert r.outcome == ValidationOutcome.DEFER and "PLAN_AT_CYCLE_START" in rules(r)
    at(w, c, 40, 3, 20, 10)
    assert SafetyValidator(c).validate(act(ActionKind.APPLY_GREEN_PLAN, plan={0: 20.0, 3: 40.0})).outcome == ValidationOutcome.DEFER


def test_validator_fails_closed_when_the_provider_crashes(prov):
    w, c = prov
    c.live_state = lambda t: (_ for _ in ()).throw(RuntimeError("boom"))
    r = SafetyValidator(c).validate(act())
    assert r.outcome == ValidationOutcome.REJECT and "VALIDATOR_ERROR" in rules(r)


def test_there_is_no_action_kind_that_writes_a_phase_state():
    assert {k.value for k in ActionKind} == {"EXTEND_GREEN", "TRUNCATE_GREEN", "END_GREEN_EARLY", "RESTORE_PHASE", "APPLY_GREEN_PLAN"}


def test_restore_that_only_shortens_an_overlong_held_green_is_accepted(prov):
    """Real-SUMO finding: a held green had already run 50 s; restoring to <= the time left only shortens it."""
    w, c = prov
    at(w, c, 10, 0, 20, 50)
    a = act(ActionKind.RESTORE_PHASE, dur=15.0, purpose=ActionPurpose.EMERGENCY_PRIORITY, vehicle_id="amb_1")
    r = SafetyValidator(c).validate(a, _city(active_priority_tls=["A1"]))
    assert r.outcome == ValidationOutcome.ACCEPT and "MAX_GREEN" not in rules(r)


def test_restore_that_would_lengthen_past_the_cap_is_still_rejected(prov):
    w, c = prov
    at(w, c, 10, 0, 5, 50)
    a = act(ActionKind.RESTORE_PHASE, dur=30.0, purpose=ActionPurpose.EMERGENCY_PRIORITY, vehicle_id="amb_1")
    r = SafetyValidator(c).validate(a, _city(active_priority_tls=["A1"]))
    assert r.outcome == ValidationOutcome.REJECT and "MAX_GREEN" in rules(r)
