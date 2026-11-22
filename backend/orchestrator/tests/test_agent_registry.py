import pytest

from backend.orchestrator.adapters import AgentContext, AgentOutput, TrafficMindAdapter
from backend.orchestrator.agent_registry import AgentRegistry, build_default_registry
from backend.orchestrator.exceptions import AgentInitializationError, AgentUnavailableError
from backend.orchestrator.schemas import AgentHealth, AgentName, ControlMode
from backend.orchestrator.simulation_coordinator import SimulationCoordinator
from backend.orchestrator.config import OrchestratorConfig

from .conftest import FakeWorld, RecordedTrafficMind


@pytest.fixture
def ctx():
    w = FakeWorld()
    c = SimulationCoordinator(sim_factory=lambda s: w)
    c.start()
    return AgentContext(c, OrchestratorConfig())


class Broken(TrafficMindAdapter):
    def _initialize(self, ctx):
        raise RuntimeError("model files missing")


def test_default_registry_registers_the_three_agents_by_mode():
    assert set(build_default_registry(ControlMode.FULL).registered()) == {
        AgentName.TRAFFIC_MIND, AgentName.GREEN_CORRIDOR, AgentName.PARK_SENSE}
    assert build_default_registry(ControlMode.TRAFFIC_MIND_ONLY).registered() == [AgentName.TRAFFIC_MIND]
    assert build_default_registry(ControlMode.FIXED_TIME).registered() == []


def test_register_twice_needs_replace():
    r = AgentRegistry()
    r.register(TrafficMindAdapter(RecordedTrafficMind()))
    with pytest.raises(ValueError):
        r.register(TrafficMindAdapter(RecordedTrafficMind()))
    r.register(TrafficMindAdapter(RecordedTrafficMind()), replace=True)


def test_initialisation_failure_is_contained_and_reported(ctx):
    r = AgentRegistry()
    r.register(Broken())
    status = r.initialize_all(ctx)[AgentName.TRAFFIC_MIND]
    assert not status.available and status.health == AgentHealth.UNAVAILABLE and "model files missing" in status.last_error
    with pytest.raises(AgentUnavailableError):
        r.get(AgentName.TRAFFIC_MIND)
    assert r.get_optional(AgentName.TRAFFIC_MIND) is None and r.available() == []


def test_one_failing_agent_does_not_stop_the_others(ctx):
    class Other(TrafficMindAdapter):
        name = AgentName.PARK_SENSE
        def _initialize(self, ctx): pass
    r = AgentRegistry()
    r.register(Broken()); r.register(Other(RecordedTrafficMind()))
    r.initialize_all(ctx)
    assert r.available() == [AgentName.PARK_SENSE]


def test_unknown_agent_raises(ctx):
    with pytest.raises(AgentUnavailableError):
        AgentRegistry().get(AgentName.GREEN_CORRIDOR)


def test_agent_adapter_can_be_initialised_and_polled_on_its_own(ctx):
    tm = RecordedTrafficMind()
    a = TrafficMindAdapter(tm)
    st = a.initialize(ctx)
    assert st.available and tm.attached is ctx.coordinator.sim
    out = a.poll(5.0)
    assert out.traffic is not None and out.recommendations and not out.errors
    assert a.status.calls_ok == 1
    a.shutdown()
    assert a.status.health == AgentHealth.STOPPED and tm.reset_count == 2


def test_failing_agent_call_degrades_but_never_raises(ctx):
    tm = RecordedTrafficMind()
    a = TrafficMindAdapter(tm)
    a.initialize(ctx)
    tm.get_traffic_status = lambda snapshot=None: {"status": "error", "code": "SIMULATION_CONNECTION", "message": "lost"}
    out = a.poll(5.0)
    assert isinstance(out, AgentOutput) and out.errors
    assert a.status.health == AgentHealth.DEGRADED and a.status.calls_failed == 1
    assert a.status.availability_pct == 0.0


def test_missing_forecast_is_tolerated(ctx):
    a = TrafficMindAdapter(RecordedTrafficMind(fail_prediction=True))
    a.initialize(ctx)
    out = a.poll(5.0)
    assert out.traffic is not None and out.traffic.forecast_method is None and out.recommendations
    assert any("predict_congestion" in e for e in out.errors)


def test_traffic_mind_is_sampled_on_its_cadence_only(ctx):
    a = TrafficMindAdapter(RecordedTrafficMind())
    a.initialize(ctx)
    assert a.poll(1.0).traffic is not None
    assert a.poll(3.0).traffic is None
    assert a.poll(6.0).traffic is not None
