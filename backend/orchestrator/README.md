# Traffora-AI Central Orchestrator

Coordinates **TrafficMind**, **GreenCorridor** and **ParkSense** over **one shared SUMO simulation**.
It collects their outputs into one city state, resolves conflicts with fixed priority rules, validates every
traffic-signal change with an independent safety layer, and only then applies it to SUMO.

> The three agents are **unchanged** (`git diff` against the merged baseline touches no agent file).
> No language model controls any signal: the decision engine and safety validator are plain, deterministic Python.

## 1. Integration strategy (what was found in the agents, and what the orchestrator does about it)

| Finding (read from the source) | Consequence | Orchestrator solution |
|---|---|---|
| The agents were built on **three different SUMO networks** (`traffic_mind` 3x3 grid, `green_corridor` 5x5 grid, `park_sense` custom). | A single shared session needs a single network. | `simulation/orchestrator/build_scenario.py` builds one scenario on TrafficMind's 3x3 grid (the only network its trained models are valid for), adding the ambulance, five parking areas and parking vehicles. Every edge/junction ID is read from the net file; nothing is hardcoded. |
| TrafficMind owns a `SimulationInterface` (labelled TraCI connection) but never steps SUMO; `attach_simulation(sim)` is its documented entry. | Reuse it. | `SimulationCoordinator` creates that `SimulationInterface` once and `TrafficMindAdapter` calls `attach_simulation(sim)`. |
| GreenCorridor's components accept any TraCI connection, but `PriorityManager` **writes** `trafficlight.setPhaseDuration` straight to SUMO. | Would bypass decision engine and validator. | The adapter gives GreenCorridor a `GatedTraciConnection`: reads pass through, the one write is **captured as a proposal**, every other `trafficlight.set*` raises `DIRECT_SIGNAL_CONTROL_BLOCKED`. |
| ParkSense reads occupancy via the **global** `traci` module. | Would depend on global connection state. | The adapter reads `parkingarea.getVehicleIDs` from the shared connection and feeds ParkSense's public `monitor.sync_zone`. |
| ParkSense resolves a destination *name* (`"hospital"`) from **its own default zones file**. | Distances would be measured on the wrong map. | The adapter passes the hospital as coordinates taken from the shared `zones.json`. |
| TrafficMind advice uses *stage ids*; SUMO uses *phase indices*. | Needs translation. | `converters.signal_actions_from_traffic_mind` maps stages to phases through TrafficMind's own program model. |
| TrafficMind: "call `advisor.set_current_plan` after a plan is installed". | Next advice must be measured against the running plan. | `TrafficMindAdapter.on_action_applied`. |
| All three share `pydantic`, `numpy`, `pandas`, `scikit-learn`; only TrafficMind pins `traci>=1.20`, `sumolib>=1.20`; GreenCorridor needs `networkx` (no requirements file in the supplied zip). | No version conflicts found. | `requirements.txt` here adds nothing new. |

## 2. Architecture

```
                 +------------------------------ Orchestrator.run_step() ------------------------------+
SUMO (1 session) |  step -> poll agents -> shared state -> events -> decision engine -> safety validator |
   ^   |         |                                                                          |           |
   |   v         |   TrafficMind adapter   GreenCorridor adapter (gated)   ParkSense adapter           v
SimulationCoordinator <---------------- apply ONLY APPROVED actions ------------------------- approved actions
```

| File | Responsibility |
|---|---|
| `schemas.py` | All Pydantic contracts and enums (see section 4). |
| `converters.py` | Agent output -> orchestrator contract (explicit, tested on real recorded outputs). |
| `adapters.py` | One adapter per agent over its real public interface; health tracking; the traffic-light gate. |
| `agent_registry.py` | Registers agents, tracks availability, contains initialisation failures. |
| `shared_state.py` | Thread-safe city state; readers receive deep copies; no module globals. |
| `event_manager.py` | Validation, duplicate prevention, priority ordering, error-safe processing. |
| `decision_engine.py` | Deterministic priority rules and conflict resolution. |
| `safety_validator.py` | Independent validation against the live signal program. |
| `simulation_coordinator.py` | The single shared SUMO session; the only code that writes to a signal. |
| `orchestrator.py` | The workflow; `initialize / start / run_step / process_events / get_city_state / get_system_status / shutdown`. |
| `service.py` | FastAPI-ready service (no web framework imported). |
| `metrics.py`, `config.py`, `exceptions.py` | Measured metrics, settings, error codes. |

## 3. How the three agents communicate

Agents never call each other. Each step the orchestrator polls them and converts their outputs:

* **TrafficMind** (every 5 s): `get_traffic_status -> detect_congestion -> predict_congestion -> generate_signal_recommendation` -> `TrafficState`, congestion/prediction events, `SignalAction`s (`APPLY_GREEN_PLAN`, `EXTEND_GREEN`, `END_GREEN_EARLY`). A forecast with `method: persistence` is not treated as a prediction. A failed forecast (for example a model/scikit-learn mismatch) degrades TrafficMind but does not stop the cycle.
* **GreenCorridor** (every step): `EmergencyDetector.update`, `plan_for_vehicle(apply=False)`, `generate_signal_priority_request`, `IntersectionMonitor.status`, `JourneyMonitor` -> `EmergencyEvent`, detection / route / priority / release / cleared events, and its captured `setPhaseDuration` calls as `EXTEND_GREEN` / `TRUNCATE_GREEN` / `RESTORE_PHASE` proposals. The orchestrator never changes the ambulance's route (route problems are reported as events only).
* **ParkSense** (every 5 s): real parking-area occupancy from the shared TraCI connection -> `get_parking_analytics` + `recommend_parking` with experimental predictions disabled -> `ParkingState`, current-demand summaries, vehicle-entry/exit, occupancy/full/availability and recommendation events. The live UI reports zone-level occupancy only; the SUMO scenario has no per-stall occupancy feed.

## 4. Common schemas

`CityState`, `TrafficState`, `EmergencyEvent`, `ParkingState`, `AgentStatus`, `AgentRecommendation`, `SignalAction`, `ParkingRecommendation`, `OrchestratorDecision`, `SystemMetrics`, `EventPriority` (+ the event envelope `OrchestratorEvent`). Enums: `EventType`, `EventStatus`, `DecisionStatus`, `ActionKind`, `ActionPurpose`, `AgentHealth`, `ControlMode`. All have timestamps, are `extra="forbid"`, and serialise with `model_dump(mode="json")`.
`SystemMetrics` fields are `None` when not measured, never guessed (for example `parking_search_time_s` is always `None`: this simulation has no search phase to measure).

## 5. Event priorities and conflict resolution

| Priority | Domain | Rule |
|---|---|---|
| `P1_EMERGENCY` | GreenCorridor | Always first. Junctions with a granted request, the one being crossed and the next 2 on the route are **locked**; TrafficMind actions there are `SUPERSEDED` (`EMERGENCY_VS_TRAFFIC`). The lock is held 10 s after the vehicle clears, then ordinary optimisation resumes. Two emergency actions for one junction: earliest ETA wins. |
| `P2_TRAFFIC` | TrafficMind | Acted on only if urgency is medium/high, a plan moves >= 5 s of green, the junction is not in its 60 s cooldown (no needless switching) and it does not clash with another action for the same junction (plan beats immediate tweak). |
| `P3_PARKING` | ParkSense | Advisory only, never touches signals. A zone on the active emergency route is `DEFERRED` (`PARKING_VS_EMERGENCY`); a zone behind a HIGH-congested junction loses to a calmer one (`TRAFFIC_VS_PARKING`). |

Events are processed P1 > P2 > P3, then oldest first; the same situation inside 30 simulated seconds is a `DUPLICATE`; a handler error marks only that event `FAILED`.

## 6. Safety validation

Every `SignalAction` is re-checked against the program **SUMO is actually running** (phases read with `getAllProgramLogics`, live phase, remaining and spent time). Outcomes: `ACCEPT`, `REJECT` (never sent), `DEFER` (valid but not now).
Rules include: simulation running; junction exists; action fresh (phase unchanged since proposed); **yellow/all-red phases are never altered**; a green may only end if a yellow/all-red follows; min/max green (emergency has its own floors); max extension; max cycle; max change per step; every stage served; plan only at the start of the cycle (`DEFER` otherwise); emergency actions need an *active* emergency vehicle whose route includes that junction, ETA and distance in range; ordinary actions on an emergency junction are rejected even if the engine let them through. There is **no action that writes a phase state string or jumps to another phase**, so conflicting movements cannot be given green by the orchestrator. If the validator itself crashes it fails closed (`REJECT`). `SimulationCoordinator.apply` additionally refuses any action not `APPROVED` *in the current step*.
Limits live in `config.SafetyConfig` (defaults mirror TrafficMind's own: 15-45 s green, 10 s change, 90 s cycle).

## 7. Setup (Windows PowerShell, repository root)

```powershell
# 1. SUMO (installer from https://sumo.dlr.de/docs/Downloads.php), then in a NEW terminal:
setx SUMO_HOME "C:\Program Files (x86)\Eclipse\Sumo"      # adjust to your SUMO folder; restart the terminal
sumo --version

# 2. Python environment
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r backend/agents/traffic_mind/requirements.txt
pip install -r backend/agents/park_sense/requirements.txt
pip install networkx
# If TrafficMind reports MODEL_LOAD_ERROR, retrain with your scikit-learn (see backend/agents/traffic_mind/README.md section 5).

# 3. Build the shared scenario (pure Python, already committed; rerun to change the ambulance departure time)
python simulation/orchestrator/build_scenario.py --ambulance-depart 1500
```

## 8. Run

```powershell
# Demo, all three agents, live narration from the real run (ambulance departs at 1500 s)
python -m backend.orchestrator.scripts.run_orchestrator --until 2400

# Same scenario with the SUMO window
python -m backend.orchestrator.scripts.run_orchestrator --until 2400 --gui

# One mode only
python -m backend.orchestrator.scripts.run_orchestrator --mode trafficmind --until 2400
python -m backend.orchestrator.scripts.run_orchestrator --mode fixed --until 2400

# Fixed-time vs TrafficMind-only vs full Traffora-AI on identical conditions (same scenario, seed, end time)
python -m backend.orchestrator.scripts.run_orchestrator --compare --until 2400 --seed 42
```
Results are written to `simulation/orchestrator/results/*.json` (git-ignored). Run the shared scenario by hand:
`sumo-gui -c simulation/orchestrator/scenarios/orchestrator_surge.sumocfg`.

**The demonstration scenario** (surge profile): normal traffic -> TrafficMind detects rising congestion on the centre junctions (surge from 1200 s) -> ParkSense sees the zones fill (cars really park in SUMO parking areas) and recommends an alternative -> the ambulance `amb_1` enters at 1500 s on the busiest approach -> GreenCorridor requests priority -> the engine locks those junctions against TrafficMind -> the validator checks each transition -> approved actions are applied -> after the ambulance passes and the hold expires, ordinary optimisation resumes. The script prints the events/decisions as they happen, from the live run.

## 9. Tests

```powershell
python -m pytest backend/orchestrator/tests -q          # orchestrator
python -m pytest backend/agents -q                      # the three agents (unchanged)
```
Tests that need SUMO (`test_real_sumo_*`) are **skipped** when SUMO/TraCI are missing, not failed. Unit and workflow tests use an in-memory stand-in for SUMO (`tests/conftest.py::FakeWorld`), real recorded TrafficMind outputs (`docs/traffic_mind/examples`), and the real ParkSense agent; the GreenCorridor stand-ins write through the real gate. None of that is presented as a SUMO result.

## 10. Example orchestration output

From the workflow test on the SUMO stand-in (**not** a real SUMO run), junction A1, ambulance ETA 15 s:

```json
{
  "decision_id": "dec-fa3c9a02810f",
  "sim_time_s": 10.0,
  "governing_rule": "P1_EMERGENCY",
  "emergency_active": true,
  "reasons": [
    "emergency active on amb_1; junctions locked for ordinary traffic: A1, B1",
    "P1 emergency: TRUNCATE_GREEN on A1 for amb_1 (ETA 15s)"
  ],
  "conflicts": [],
  "signal_actions": [
    {
      "tls_id": "A1",
      "kind": "TRUNCATE_GREEN",
      "source_agent": "green_corridor",
      "status": "APPLIED",
      "duration_s": 4.0,
      "vehicle_id": "amb_1",
      "eta_s": 15.0,
      "validation": "ACCEPT",
      "rules_checked": 14
    }
  ]
}
```

## 11. FastAPI integration

`backend.orchestrator.api` exposes the FastAPI endpoints. `GET /analytics/parking` returns the latest measured occupancy snapshot; optional `destination_id` and `origin_junction` query parameters re-rank recommendations using the selected destination and actual connected SUMO route geometry. Route congestion is used only when TrafficMind has observed levels for route edges. ETA and unavailable routes remain `null`/empty rather than estimated.

```python
# future backend/main.py
service = OrchestratorService()
@router.post("/simulation/start")  def start(): return service.start_simulation()
@router.get("/city-state")          def state(): return service.get_city_state()
```

## 12. Known limitations

* **Not yet run against real SUMO by the author of this change**: the development sandbox had no SUMO/TraCI. The scenario files are validated structurally (IDs, lane lengths, file references) but the real-SUMO tests and the demo/comparison commands must be run on a machine with SUMO. No performance figure is claimed anywhere.
* The comparison uses one seed per mode; treat differences as indicative.
* TrafficMind's trained models were pickled with scikit-learn 1.7; with a different version `predict_congestion` returns `MODEL_LOAD_ERROR`. The orchestrator then continues without forecasts (TrafficMind marked DEGRADED).
* GreenCorridor's `PriorityManager` assumes its `setPhaseDuration` was applied. If the validator rejects it, GreenCorridor's internal request state says "granted" while SUMO did not change; it simply proposes again on the next step. Its `_restore` can ask to give the *current* phase its full programmed duration again; the validator accepts that only if the resulting green stays within limits.
* GreenCorridor and ParkSense were developed on other networks; only TrafficMind's grid is used here, so GreenCorridor's own measured 23 % result does not transfer.
* ParkSense's demand model uses a simulated clock (`OrchestratorConfig.sim_clock_start`, default 08:00) because it expects a time of day; its training history is synthetic.
* Parking search time is not measurable here (parking vehicles are scripted to stop at an area). Emergency "priority response time" is the delay from the priority request to the first applied action for it.
* TrafficMind's plan installation follows its own harness (`evaluate_signals.py`), which needs `setProgramLogic`; it is only done at the start of a cycle.
* The orchestrator does not reroute the ambulance, and the dashboard is not built.
