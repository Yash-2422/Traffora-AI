import json
import xml.etree.ElementTree as ET
from pathlib import Path
from types import SimpleNamespace

import pytest

from backend.orchestrator.adapters import GatedTraciConnection
from backend.orchestrator.config import OrchestratorConfig, SCENARIO_DIR
from backend.orchestrator.exceptions import (DirectSignalControlBlockedError, SimulationConnectionError,
                                             SimulationEndedError, SimulationNotRunningError, UnsafeActionError)
from backend.orchestrator.network import load_network
from backend.orchestrator.schemas import (ActionKind, ActionPurpose, AgentName, DecisionStatus, EventPriority, SignalAction,
                                          ValidationOutcome, ValidationSummary)
from backend.orchestrator.simulation_coordinator import SimulationCoordinator

from .conftest import REPO_ROOT, FakeWorld


def coord(world=None):
    w = world or FakeWorld()
    return w, SimulationCoordinator(sim_factory=lambda s: w)


def approved(c, kind=ActionKind.EXTEND_GREEN, tls="A1", dur=20.0, plan=None, phase=0):
    a = SignalAction(tls_id=tls, kind=kind, purpose=ActionPurpose.TRAFFIC_OPTIMIZATION, source_agent=AgentName.TRAFFIC_MIND,
                     priority=EventPriority.P2_TRAFFIC, created_sim_time_s=c.sim_time_s, duration_s=None if plan else dur,
                     green_plan=plan or {}, expected_phase_index=phase)
    a.validation = ValidationSummary(outcome=ValidationOutcome.ACCEPT, sim_time_s=c.sim_time_s)
    a.status = DecisionStatus.APPROVED
    return a


def test_network_parser_preserves_sumolane_and_junction_geometry():
    network = load_network(REPO_ROOT / "simulation" / "traffic_mind" / "sample_network" / "grid3x3.net.xml")
    assert any(junction["shape"] for junction in network["junctions"])
    assert any(lane["shape"] and not lane["internal"] for lane in network["lane_geometry"])
    assert any(connection["shape"] for connection in network["connections"])
    assert network["tls_links"]


# ---- lifecycle -------------------------------------------------------------------------------------
def test_one_simulation_is_started_and_start_is_idempotent():
    created = []
    w = FakeWorld()
    c = SimulationCoordinator(sim_factory=lambda s: created.append(1) or w)
    c.start(); c.start()
    assert len(created) == 1 and c.is_running and len(c.known_signal_ids()) == 9


def test_start_failure_is_reported_as_connection_error():
    def factory(s):
        raise RuntimeError("no sumo")
    c = SimulationCoordinator(sim_factory=factory)
    with pytest.raises(SimulationConnectionError):
        c.start()
    assert not c.is_running


def test_step_advances_one_second_and_tracks_arrivals():
    w, c = coord()
    c.start()
    assert c.step().sim_time_s == 1.0
    w.pending_departed, w.pending_arrived = ["v9"], ["v9"]
    obs = c.step()
    assert c.sim_time_s == 2.0 and obs.arrived == ["v9"]
    assert c.arrival_time_s["v9"] == 2.0 and c.depart_time_s["v9"] == 2.0


def test_end_time_raises_simulation_ended():
    w, c = coord(FakeWorld(end_time=3))
    c.start()
    for _ in range(3):
        c.step()
    assert c.has_ended
    with pytest.raises(SimulationEndedError):
        c.step()


def test_no_vehicles_left_ends_the_run():
    w, c = coord()
    c.start(); c.step()
    w.expected = 0
    with pytest.raises(SimulationEndedError):
        c.step()
    assert c.end_reason == "no_vehicles_left"


def test_lost_connection_is_reported_and_marks_session_over():
    w, c = coord()
    w.fail_on_step = 2
    c.start(); c.step(); c.step()
    with pytest.raises(SimulationConnectionError):
        c.step()
    assert not c.is_running and c.end_reason == "connection_lost"


def test_step_before_start_and_after_close():
    _, c = coord()
    with pytest.raises(SimulationNotRunningError):
        c.step()
    c.start(); c.close(); c.close()
    with pytest.raises(SimulationNotRunningError):
        c.step()


def test_program_is_read_from_the_simulation_not_invented():
    w, c = coord()
    c.start()
    p = c.program_info("A1")
    assert [x.kind for x in p.phases] == ["green", "yellow", "all_red", "green", "yellow", "all_red"]
    assert p.green_phase_indices == [0, 3] and p.cycle_s == 70.0


# ---- control ---------------------------------------------------------------------------------------
@pytest.mark.parametrize("status,outcome", [(DecisionStatus.PROPOSED, ValidationOutcome.ACCEPT),
                                            (DecisionStatus.REJECTED, ValidationOutcome.REJECT)])
def test_unapproved_actions_never_reach_sumo(status, outcome):
    w, c = coord(); c.start(); c.step()
    a = approved(c)
    a.status = status
    a.validation = ValidationSummary(outcome=outcome, sim_time_s=c.sim_time_s)
    with pytest.raises(UnsafeActionError):
        c.apply(a)
    assert w.calls == []


def test_action_without_validation_or_with_stale_validation_is_refused():
    w, c = coord(); c.start(); c.step()
    a = approved(c)
    a.validation = None
    with pytest.raises(UnsafeActionError):
        c.apply(a)
    b = approved(c)
    c.step()                                  # validation was for the previous step
    with pytest.raises(UnsafeActionError):
        c.apply(b)
    assert w.calls == []


def test_approved_duration_action_is_applied():
    w, c = coord(); c.start(); c.step()
    a = approved(c, dur=25.0)
    assert c.apply(a).ok and a.status == DecisionStatus.APPLIED
    assert w.calls == [("setPhaseDuration", "A1", c.sim_time_s + 25.0 - 0 if False else 25.0)]


def test_plan_is_installed_at_cycle_start_without_jumping_phase():
    w, c = coord(); c.start(); c.step()
    a = approved(c, ActionKind.APPLY_GREEN_PLAN, plan={0: 20.0, 3: 40.0})
    assert c.apply(a).ok
    kinds = [x[0] for x in w.calls]
    assert kinds == ["setProgramLogic", "setPhase", "setPhaseDuration"]
    assert w.calls[1] == ("setPhase", "A1", 0)                       # same phase that was already running
    assert w.durations["A1"] == [20.0, 3.0, 2.0, 40.0, 3.0, 2.0]     # only greens changed
    assert c.program_info("A1").phases[3].duration_s == 40.0          # program re-read after the change


def test_plan_refused_when_not_at_cycle_start():
    w, c = coord(); c.start(); c.step()
    w.phase["A1"] = 3
    a = approved(c, ActionKind.APPLY_GREEN_PLAN, plan={0: 20.0, 3: 40.0}, phase=3)
    r = c.apply(a)
    assert not r.ok and a.status == DecisionStatus.FAILED and "start of the cycle" in a.apply_error
    assert w.calls == []


def test_sumo_refusal_marks_action_failed_without_crashing():
    w, c = coord(); c.start(); c.step()
    def refuse(t, d):
        raise ValueError("TraCI says no")
    w.trafficlight.setPhaseDuration = refuse
    a = approved(c)
    r = c.apply(a)
    assert not r.ok and a.status == DecisionStatus.FAILED and "TraCI says no" in a.apply_error


def test_lost_connection_while_applying_raises():
    w, c = coord(); c.start(); c.step()
    class FatalTraCIError(Exception):
        pass
    def dead(t, d):
        raise FatalTraCIError("socket")
    w.trafficlight.setPhaseDuration = dead
    with pytest.raises(SimulationConnectionError):
        c.apply(approved(c))


def test_traffic_sample_comes_from_sumo_readings():
    w, c = coord(); c.start(); c.step()
    s = c.sample_traffic()
    assert (s.vehicles, s.halting, s.mean_waiting_time_s, s.avg_queue_length_m) == (2, 1, 4.0, 12.0)


# ---- the gate that keeps GreenCorridor from writing to SUMO directly --------------------------------
def test_gate_captures_the_one_allowed_write_and_does_not_send_it():
    w = FakeWorld(); w.start()
    g = GatedTraciConnection(w)
    g.trafficlight.setPhaseDuration("A1", 12)
    assert [(x.tls_id, x.seconds) for x in g.captured] == [("A1", 12.0)] and w.calls == []


@pytest.mark.parametrize("name", ["setPhase", "setProgramLogic", "setRedYellowGreenState", "setProgram", "setCompleteRedYellowGreenDefinition"])
def test_gate_blocks_every_other_traffic_light_setter(name):
    w = FakeWorld(); w.start()
    with pytest.raises(DirectSignalControlBlockedError):
        getattr(GatedTraciConnection(w).trafficlight, name)("A1", 0)
    assert w.calls == []


def test_gate_passes_reads_through_and_looks_like_a_plain_connection():
    w = FakeWorld(); w.start(); w.time = 7
    g = GatedTraciConnection(w)
    assert g.simulation.getTime() == 7 and g.trafficlight.getPhase("A1") == 0
    assert not hasattr(g, "traci")          # GreenCorridor's _resolve_traci() must use the connection itself


# ---- scenario files (real files in the repo, no SUMO needed) -----------------------------------------
NET = REPO_ROOT / "simulation/traffic_mind/sample_network/grid3x3.net.xml"


def test_scenario_files_match_the_real_network():
    net = ET.parse(NET).getroot()
    lanes = {l.get("id"): float(l.get("length")) for e in net.findall("edge") for l in e.findall("lane")}
    edges = {e.get("id") for e in net.findall("edge")}
    add = ET.parse(SCENARIO_DIR / "orchestrator.add.xml").getroot()
    areas = add.findall("parkingArea")
    assert len(areas) == 5
    for pa in areas:
        assert pa.get("lane") in lanes
        assert 0 <= float(pa.get("startPos")) < float(pa.get("endPos")) <= lanes[pa.get("lane")]
    vtypes = {v.get("id") for v in add.findall("vType")}
    rou = ET.parse(SCENARIO_DIR / "orchestrator.rou.xml").getroot()
    trips = rou.findall("trip")
    assert [float(t.get("depart")) for t in trips] == sorted(float(t.get("depart")) for t in trips)
    ids = {a.get("id") for a in areas}
    for t in trips:
        assert t.get("from") in edges and t.get("to") in edges and t.get("type") in vtypes
        for s in t.findall("stop"):
            assert s.get("parkingArea") in ids
    amb = next(t for t in trips if t.get("id") == "amb_1")
    assert amb.get("type") == "ambulance"


@pytest.mark.parametrize("profile", ["surge", "mixed"])
def test_sumocfg_references_existing_files(profile):
    cfg = SCENARIO_DIR / f"orchestrator_{profile}.sumocfg"
    root = ET.parse(cfg).getroot()
    for tag in ("net-file", "route-files", "additional-files"):
        for f in root.find(f"input/{tag}").get("value").split(","):
            assert (cfg.parent / f).is_file(), f


def test_zones_file_is_loadable_by_parksense_and_lanes_exist():
    from backend.agents.park_sense.occupancy_monitor import load_zones
    zones = load_zones(SCENARIO_DIR / "zones.json")
    areas = {p.get("id"): p.get("lane") for p in ET.parse(SCENARIO_DIR / "orchestrator.add.xml").getroot().findall("parkingArea")}
    assert {z.zone_id: z.lane for z in zones} == areas
    assert "hospital" in json.loads((SCENARIO_DIR / "zones.json").read_text())["destinations"]


# ---- real SUMO (skipped when SUMO / traci are not installed) --------------------------------------------
def _sumo_ready():
    try:
        import traci  # noqa: F401
        from backend.agents.traffic_mind.simulation_interface import find_sumo_binary
        return find_sumo_binary() is not None and hasattr(traci, "start")
    except Exception:
        return False


needs_sumo = pytest.mark.skipif(not _sumo_ready(), reason="SUMO / traci not installed")


@needs_sumo
def test_real_sumo_single_shared_session_steps_and_reads_programs():
    c = SimulationCoordinator(OrchestratorConfig().simulation)
    c.start()
    try:
        for _ in range(10):
            c.step()
        assert c.sim_time_s == 10.0 and len(c.known_signal_ids()) == 9
        assert c.program_info(c.known_signal_ids()[0]).green_phase_indices
        assert c.sample_traffic().vehicles >= 0
    finally:
        c.close()
