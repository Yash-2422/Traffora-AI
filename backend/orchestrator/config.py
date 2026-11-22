"""Orchestrator configuration. All paths are derived from the repository layout.

Nothing here is machine specific. Override with environment variables (``TRAFFORA_*``)
or by passing a modified :class:`OrchestratorConfig` to the orchestrator.
"""

from __future__ import annotations

import os
from datetime import datetime
from pathlib import Path
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

# backend/orchestrator/config.py -> repo root is two levels above this folder
REPO_ROOT = Path(__file__).resolve().parents[2]
SIM_DIR = REPO_ROOT / "simulation" / "orchestrator"
SCENARIO_DIR = SIM_DIR / "scenarios"
RESULTS_DIR = SIM_DIR / "results"
DEFAULT_SCENARIO = "surge"


class _Cfg(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)


class SimulationSettings(_Cfg):
    """One shared SUMO session for all agents."""

    scenario: str = DEFAULT_SCENARIO
    sumocfg: Optional[Path] = None
    seed: int = 42
    step_length_s: float = Field(default=1.0, gt=0)
    end_time_s: int = Field(default=3600, gt=0)
    gui: bool = False
    label: str = "traffora_shared"
    sample_interval_s: int = Field(default=5, ge=1)       # TrafficMind's documented cadence
    parking_interval_s: int = Field(default=5, ge=1)

    def resolved_sumocfg(self) -> Path:
        if self.sumocfg is not None:
            return Path(self.sumocfg)
        return SCENARIO_DIR / f"orchestrator_{self.scenario}.sumocfg"


class SafetyConfig(_Cfg):
    """Conservative defaults. TrafficMind's own limits (15-45 s green, 10 s change, 90 s cycle)
    are mirrored here; the validator does not trust the agent to have applied them."""

    min_green_s: float = Field(default=15.0, gt=0)           # served green before a normal change
    emergency_min_green_s: float = Field(default=4.0, gt=0)  # served green before emergency truncation
    max_green_s: float = Field(default=45.0, gt=0)
    emergency_max_green_s: float = Field(default=60.0, gt=0)
    max_extension_s: float = Field(default=20.0, gt=0)
    max_cycle_s: float = Field(default=90.0, gt=0)
    max_green_change_s: float = Field(default=10.0, gt=0)
    min_phase_duration_s: float = Field(default=1.0, gt=0)
    cycle_start_tolerance_s: float = Field(default=10.0, gt=0)
    emergency_horizon_m: float = Field(default=600.0, gt=0)
    max_emergency_eta_s: float = Field(default=120.0, gt=0)


class DecisionConfig(_Cfg):
    """Deterministic rules of the decision engine."""

    junction_cooldown_s: float = Field(default=60.0, ge=0)      # min time between ordinary changes
    min_plan_change_s: float = Field(default=5.0, ge=0)         # ignore plans that move less green
    act_on_priorities: tuple = ("medium", "high")
    post_release_hold_s: float = Field(default=10.0, ge=0)      # keep the lock after the ambulance clears
    parking_high_occupancy_pct: float = Field(default=80.0, ge=0, le=100)
    emergency_lookahead_intersections: int = Field(default=2, ge=1)


class EventConfig(_Cfg):
    duplicate_window_s: float = Field(default=30.0, ge=0)
    history_size: int = Field(default=1000, ge=10)
    max_future_skew_s: float = Field(default=5.0, ge=0)


class OrchestratorConfig(_Cfg):
    simulation: SimulationSettings = Field(default_factory=SimulationSettings)
    safety: SafetyConfig = Field(default_factory=SafetyConfig)
    decision: DecisionConfig = Field(default_factory=DecisionConfig)
    events: EventConfig = Field(default_factory=EventConfig)
    decision_history: int = Field(default=500, ge=10)
    sim_clock_start: datetime = datetime(2026, 11, 24, 8, 0, 0)   # simulated wall clock for ParkSense
    parking_destination: str = "hospital"                         # ParkSense destination name
    zones_file: Optional[Path] = None

    def resolved_zones_file(self) -> Path:
        return Path(self.zones_file) if self.zones_file else SCENARIO_DIR / "zones.json"

    @classmethod
    def from_env(cls) -> "OrchestratorConfig":
        """Build a config from ``TRAFFORA_SCENARIO``, ``TRAFFORA_SUMOCFG``, ``TRAFFORA_SEED``,
        ``TRAFFORA_END_TIME`` and ``TRAFFORA_ZONES`` when they are set."""
        sim = SimulationSettings()
        if os.environ.get("TRAFFORA_SCENARIO"):
            sim.scenario = os.environ["TRAFFORA_SCENARIO"]
        if os.environ.get("TRAFFORA_SUMOCFG"):
            sim.sumocfg = Path(os.environ["TRAFFORA_SUMOCFG"])
        if os.environ.get("TRAFFORA_SEED"):
            sim.seed = int(os.environ["TRAFFORA_SEED"])
        if os.environ.get("TRAFFORA_END_TIME"):
            sim.end_time_s = int(os.environ["TRAFFORA_END_TIME"])
        cfg = cls(simulation=sim)
        if os.environ.get("TRAFFORA_ZONES"):
            cfg.zones_file = Path(os.environ["TRAFFORA_ZONES"])
        return cfg
