"""Shared test fixtures.

* ``traci`` may be missing on a development machine; GreenCorridor imports it at module level for its
  exception classes only, so a minimal stub is installed *only if the real package is absent*.
* ``FakeWorld`` is a tiny in-memory stand-in for the SUMO/TraCI connection (traffic lights with the same
  6-phase program as the real grid: green 30 / yellow 3 / all-red 2, twice). It is a mock of SUMO, used
  by unit/integration tests. Real-SUMO tests are in test_simulation_coordinator.py and are skipped
  when SUMO is not installed.
* ``RecordedTrafficMind`` replays REAL TrafficMind outputs recorded in docs/traffic_mind/examples.
"""

from __future__ import annotations

import json
import sys
import types
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

try:  # pragma: no cover - depends on the machine
    import traci  # noqa: F401
except ImportError:  # pragma: no cover
    stub = types.ModuleType("traci")
    exc = types.ModuleType("traci.exceptions")

    class TraCIException(Exception):
        pass

    class FatalTraCIError(Exception):
        pass

    exc.TraCIException, exc.FatalTraCIError = TraCIException, FatalTraCIError
    stub.exceptions, stub.TraCIException, stub.FatalTraCIError = exc, TraCIException, FatalTraCIError
    stub.getConnection = lambda label: (_ for _ in ()).throw(KeyError(label))
    sys.modules["traci"], sys.modules["traci.exceptions"] = stub, exc

from backend.orchestrator.config import OrchestratorConfig  # noqa: E402

EXAMPLES = REPO_ROOT / "docs" / "traffic_mind" / "examples"
TLS_IDS = [f"{r}{c}" for r in "ABC" for c in "012"]     # same ids as TrafficMind's 3x3 grid
STATES = ["GGgrrrGGgrrr", "yyyrrryyyrrr", "rrrrrrrrrrrr", "rrrGGgrrrGGg", "rrryyyrrryyy", "rrrrrrrrrrrr"]
DURATIONS = [30.0, 3.0, 2.0, 30.0, 3.0, 2.0]


class FakeWorld:
    """In-memory TraCI connection + TrafficMind-style SimulationInterface in one object."""

    def __init__(self, end_time: int = 600) -> None:
        self.time = 0.0
        self.end_time = end_time
        self.running = False
        self.ended = False
        self.fail_on_step: int = -1
        self._spent_map: Dict[str, float] = {}
        self.calls: List[tuple] = []                        # every traffic-light write, in order
        self.phase = {t: 0 for t in TLS_IDS}
        self.switch = {t: DURATIONS[0] for t in TLS_IDS}
        self.durations = {t: list(DURATIONS) for t in TLS_IDS}
        self.parked: Dict[str, List[str]] = {f"PA_{c}": [] for c in "ABCDE"}
        self.departed: List[str] = []
        self.arrived: List[str] = []
        self.pending_departed: List[str] = []
        self.pending_arrived: List[str] = []
        self.expected = 5
        self.config = SimpleNamespace(label="fake")
        self.simulation = SimpleNamespace(
            getTime=lambda: self.time, getMinExpectedNumber=lambda: self.expected,
            getDepartedIDList=lambda: list(self.departed), getArrivedIDList=lambda: list(self.arrived))
        self.trafficlight = SimpleNamespace(
            getIDList=lambda: list(TLS_IDS), getProgram=lambda t: "0", getPhase=lambda t: self.phase[t],
            getNextSwitch=lambda t: self.switch[t], getSpentDuration=self._spent,
            getAllProgramLogics=self._logics, setPhaseDuration=self._set_duration,
            setProgramLogic=self._set_logic, setPhase=self._set_phase)
        self.parkingarea = SimpleNamespace(getIDList=lambda: list(self.parked),
                                           getVehicleIDs=lambda z: list(self.parked[z]))
        zones = json.loads((REPO_ROOT / "simulation/orchestrator/scenarios/zones.json").read_text())["zones"]
        self.lane = SimpleNamespace(getIDList=lambda: [z["lane"] for z in zones])

    # ---- TraCI-ish ------------------------------------------------------
    def _spent(self, t):
        return self._spent_map.get(t, 0.0)

    def _logics(self, t):
        phases = [SimpleNamespace(state=STATES[i], duration=self.durations[t][i], minDur=self.durations[t][i],
                                  maxDur=self.durations[t][i]) for i in range(6)]
        return [SimpleNamespace(programID="0", phases=phases, currentPhaseIndex=self.phase[t])]

    def _set_duration(self, t, d):
        self.calls.append(("setPhaseDuration", t, float(d)))
        self.switch[t] = self.time + float(d)

    def _set_logic(self, t, logic):
        self.calls.append(("setProgramLogic", t, [p.duration for p in logic.phases]))
        self.durations[t] = [p.duration for p in logic.phases]

    def _set_phase(self, t, i):
        self.calls.append(("setPhase", t, i))
        self.phase[t] = i
        self._spent_map[t] = 0.0

    # ---- SimulationInterface-ish -----------------------------------------
    @property
    def is_running(self):
        return self.running

    @property
    def has_ended(self):
        return self.ended

    @property
    def current_time(self):
        return self.time

    def start(self):
        self.running = True
        self._spent_map = {}

    def close(self):
        self.running = False

    def _require_running(self):
        if not self.running:
            raise RuntimeError("not running")
        return self

    def step(self, n=1):
        if int(self.time) == self.fail_on_step:
            self.running = False
            raise RuntimeError("socket closed")
        self.time += 1.0
        self.departed, self.arrived = self.pending_departed, self.pending_arrived
        self.pending_departed, self.pending_arrived = [], []
        for t in TLS_IDS:
            self._spent_map[t] = self._spent_map.get(t, 0.0) + 1.0
            if self.time >= self.switch[t] - 1e-9:
                self.phase[t] = (self.phase[t] + 1) % 6
                self.switch[t] = self.time + self.durations[t][self.phase[t]]
                self._spent_map[t] = 0.0
        if self.time >= self.end_time:
            self.ended = True
        return self.time

    def read_observation(self):
        from backend.agents.traffic_mind.schemas import RawEdgeObservation, RawObservation
        edge = RawEdgeObservation(edge_id="A0A1", vehicle_ids=["v1", "v2"], vehicle_count=2, halting_count=1,
                                  occupancy_pct=10.0, mean_speed_mps=3.0, waiting_time_sum_s=8.0, queue_length_m=12.0)
        return RawObservation(time_s=self.time, total_vehicles=2, edges=[edge], signals=[])


@pytest.fixture
def world():
    return FakeWorld()


def _load(name):
    return json.loads((EXAMPLES / name).read_text())


class RecordedTrafficMind:
    """Stands in for ``backend.agents.traffic_mind.agent``; returns real recorded TrafficMind outputs."""

    def __init__(self, fail_prediction: bool = False, world=None) -> None:
        self.world = world     # when given, each junction's *live* phase is stamped on the recorded advice
        self.status, self.congestion = _load("traffic_status.json"), _load("congestion.json")
        self.prediction, self.advice = _load("prediction.json"), _load("signal_recommendation.json")
        self.fail_prediction = fail_prediction
        self.attached = None
        self.reset_count = 0
        self.applied_plans: List[tuple] = []
        stages = [SimpleNamespace(stage_id=1, green_phase=0), SimpleNamespace(stage_id=2, green_phase=3)]
        advisor = SimpleNamespace(program=lambda j: SimpleNamespace(stages=stages),
                                  set_current_plan=lambda j, p: self.applied_plans.append((j, dict(p))))
        self._agent = SimpleNamespace(advisor=advisor)

    def reset_agent(self):
        self.reset_count += 1

    def attach_simulation(self, sim):
        self.attached = sim

    def get_agent(self):
        return self._agent

    def get_traffic_status(self, snapshot=None):
        if self.world is not None:
            for j in self.status["junctions"]:
                j["current_phase"] = self.world.phase[j["junction_id"]]
                j["phase_remaining_s"] = max(0.0, self.world.switch[j["junction_id"]] - self.world.time)
        return self.status

    def detect_congestion(self, snapshot=None):
        return self.congestion

    def predict_congestion(self, snapshot=None, horizon_s=None):
        if self.fail_prediction:
            return {"status": "error", "code": "MODEL_LOAD_ERROR", "message": "model does not match this code"}
        return self.prediction

    def generate_signal_recommendation(self, snapshot=None):
        if self.world is not None:
            for r in self.advice["recommendations"]:
                r["current_phase"] = self.world.phase[r["junction_id"]]
        return self.advice


@pytest.fixture
def recorded_tm():
    return RecordedTrafficMind()


@pytest.fixture
def cfg(tmp_path):
    c = OrchestratorConfig()
    c.simulation.end_time_s = 600
    return c
