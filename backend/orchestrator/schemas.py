"""Common data contracts of the Central Orchestrator (Pydantic v2, JSON serialisable).

Design rules
------------
* One vocabulary for all agents. Agent-specific models (TrafficMind's Pydantic models, GreenCorridor's
  dataclasses, ParkSense's dataclasses) are *converted* into these contracts by the explicit functions
  in :mod:`backend.orchestrator.converters`; they are never duplicated or replaced.
* Every model that crosses a module boundary carries a timestamp: ``timestamp`` (UTC wall clock) and,
  where it describes the simulation, ``sim_time_s``.
* Enums are ``str`` enums so ``model_dump(mode="json")`` and ``json.dumps`` just work.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)


# --------------------------------------------------------------------------- #
# Enums
# --------------------------------------------------------------------------- #
class AgentName(str, Enum):
    TRAFFIC_MIND = "traffic_mind"
    GREEN_CORRIDOR = "green_corridor"
    PARK_SENSE = "park_sense"
    ORCHESTRATOR = "orchestrator"


class AgentHealth(str, Enum):
    UNINITIALIZED = "UNINITIALIZED"
    READY = "READY"
    DEGRADED = "DEGRADED"        # running, but recent calls failed
    UNAVAILABLE = "UNAVAILABLE"  # failed to initialise or disabled
    STOPPED = "STOPPED"


class EventPriority(str, Enum):
    """Operational priority. Lower ``rank`` is more urgent (Priority 1 = emergency safety)."""

    P1_EMERGENCY = "P1_EMERGENCY"
    P2_TRAFFIC = "P2_TRAFFIC"
    P3_PARKING = "P3_PARKING"
    INFO = "INFO"

    @property
    def rank(self) -> int:
        return {"P1_EMERGENCY": 1, "P2_TRAFFIC": 2, "P3_PARKING": 3, "INFO": 4}[self.value]


class EventType(str, Enum):
    TRAFFIC_CONGESTION = "TRAFFIC_CONGESTION"
    TRAFFIC_PREDICTION_ALERT = "TRAFFIC_PREDICTION_ALERT"
    EMERGENCY_DETECTED = "EMERGENCY_DETECTED"
    EMERGENCY_ROUTE_UPDATE = "EMERGENCY_ROUTE_UPDATE"
    SIGNAL_PRIORITY_REQUEST = "SIGNAL_PRIORITY_REQUEST"
    PRIORITY_RELEASED = "PRIORITY_RELEASED"
    EMERGENCY_CLEARED = "EMERGENCY_CLEARED"
    PARKING_OCCUPANCY_CHANGE = "PARKING_OCCUPANCY_CHANGE"
    PARKING_DEMAND_ALERT = "PARKING_DEMAND_ALERT"
    PARKING_VEHICLE_ENTERED = "PARKING_VEHICLE_ENTERED"
    PARKING_VEHICLE_LEFT = "PARKING_VEHICLE_LEFT"
    PARKING_ZONE_FULL = "PARKING_ZONE_FULL"
    PARKING_AVAILABILITY_INCREASED = "PARKING_AVAILABILITY_INCREASED"
    PARKING_RECOMMENDATION_GENERATED = "PARKING_RECOMMENDATION_GENERATED"
    AGENT_STATUS_CHANGE = "AGENT_STATUS_CHANGE"


# The priority every event type is expected to carry (validated by the event manager).
EVENT_TYPE_PRIORITY: Dict[EventType, EventPriority] = {
    EventType.EMERGENCY_DETECTED: EventPriority.P1_EMERGENCY,
    EventType.EMERGENCY_ROUTE_UPDATE: EventPriority.P1_EMERGENCY,
    EventType.SIGNAL_PRIORITY_REQUEST: EventPriority.P1_EMERGENCY,
    EventType.PRIORITY_RELEASED: EventPriority.P1_EMERGENCY,
    EventType.EMERGENCY_CLEARED: EventPriority.P1_EMERGENCY,
    EventType.TRAFFIC_CONGESTION: EventPriority.P2_TRAFFIC,
    EventType.TRAFFIC_PREDICTION_ALERT: EventPriority.P2_TRAFFIC,
    EventType.PARKING_OCCUPANCY_CHANGE: EventPriority.P3_PARKING,
    EventType.PARKING_DEMAND_ALERT: EventPriority.P3_PARKING,
    EventType.PARKING_VEHICLE_ENTERED: EventPriority.P3_PARKING,
    EventType.PARKING_VEHICLE_LEFT: EventPriority.P3_PARKING,
    EventType.PARKING_ZONE_FULL: EventPriority.P3_PARKING,
    EventType.PARKING_AVAILABILITY_INCREASED: EventPriority.P3_PARKING,
    EventType.PARKING_RECOMMENDATION_GENERATED: EventPriority.P3_PARKING,
    EventType.AGENT_STATUS_CHANGE: EventPriority.INFO,
}


class EventStatus(str, Enum):
    PENDING = "PENDING"
    PROCESSING = "PROCESSING"
    PROCESSED = "PROCESSED"
    FAILED = "FAILED"
    DUPLICATE = "DUPLICATE"


class ActionKind(str, Enum):
    """Signal operations the orchestrator understands. Each maps to ONE existing, bounded TraCI
    operation (see ``SimulationCoordinator.apply``). There is deliberately no 'set phase state'."""

    EXTEND_GREEN = "EXTEND_GREEN"            # lengthen the running green
    TRUNCATE_GREEN = "TRUNCATE_GREEN"        # shorten a conflicting green so the program advances
    END_GREEN_EARLY = "END_GREEN_EARLY"      # same operation, requested by TrafficMind
    RESTORE_PHASE = "RESTORE_PHASE"          # GreenCorridor handing the phase back
    APPLY_GREEN_PLAN = "APPLY_GREEN_PLAN"    # new green durations at a cycle start


class ActionPurpose(str, Enum):
    EMERGENCY_PRIORITY = "EMERGENCY_PRIORITY"
    TRAFFIC_OPTIMIZATION = "TRAFFIC_OPTIMIZATION"
    RESTORE_NORMAL = "RESTORE_NORMAL"


class DecisionStatus(str, Enum):
    PROPOSED = "PROPOSED"        # produced by an agent / the engine, not yet validated
    APPROVED = "APPROVED"        # engine and safety validator both accepted
    APPLIED = "APPLIED"          # sent to SUMO
    REJECTED = "REJECTED"        # unsafe or invalid: never sent
    DEFERRED = "DEFERRED"        # not now (cooldown, wait for cycle start, ...); may be retried
    SUPERSEDED = "SUPERSEDED"    # lost a conflict against a higher priority
    ADVISORY = "ADVISORY"        # recommendation only (parking): nothing to execute
    FAILED = "FAILED"            # accepted but SUMO refused / connection error


class ValidationOutcome(str, Enum):
    ACCEPT = "ACCEPT"
    REJECT = "REJECT"
    DEFER = "DEFER"


class ControlMode(str, Enum):
    """Used for the fair three-way comparison on identical simulation conditions."""

    FIXED_TIME = "fixed_time"            # no agent acts; the network's own fixed program runs
    TRAFFIC_MIND_ONLY = "traffic_mind"   # TrafficMind advice applied (after validation), nothing else
    FULL = "full"                        # all three agents coordinated by the orchestrator


class EmergencyPhase(str, Enum):
    DETECTED = "DETECTED"
    EN_ROUTE = "EN_ROUTE"
    PRIORITY_ACTIVE = "PRIORITY_ACTIVE"
    ARRIVED = "ARRIVED"


# --------------------------------------------------------------------------- #
# Agent status / events
# --------------------------------------------------------------------------- #
class AgentStatus(_Model):
    agent: AgentName
    health: AgentHealth = AgentHealth.UNINITIALIZED
    available: bool = False
    last_success_sim_time_s: Optional[float] = None
    last_error: Optional[str] = None
    calls_ok: int = Field(default=0, ge=0)
    calls_failed: int = Field(default=0, ge=0)
    timestamp: datetime = Field(default_factory=utc_now)

    @property
    def availability_pct(self) -> float:
        total = self.calls_ok + self.calls_failed
        if total == 0:
            return 100.0 if self.available else 0.0
        return round(100.0 * self.calls_ok / total, 2)


class OrchestratorEvent(_Model):
    """Envelope for everything agents report. ``dedupe_key`` identifies "the same situation"."""

    event_id: str = Field(default_factory=lambda: new_id("evt"))
    event_type: EventType
    source_agent: AgentName
    priority: EventPriority
    sim_time_s: float = Field(ge=0)
    timestamp: datetime = Field(default_factory=utc_now)
    payload: Dict[str, Any] = Field(default_factory=dict)
    dedupe_key: Optional[str] = None
    status: EventStatus = EventStatus.PENDING
    error: Optional[str] = None
    processed_sim_time_s: Optional[float] = None

    @field_validator("payload")
    @classmethod
    def _payload_json(cls, value: Dict[str, Any]) -> Dict[str, Any]:
        import json

        try:
            json.dumps(value, default=str)
        except (TypeError, ValueError) as exc:  # pragma: no cover - defensive
            raise ValueError(f"payload must be JSON serialisable: {exc}") from exc
        return value


# --------------------------------------------------------------------------- #
# City state building blocks
# --------------------------------------------------------------------------- #
class JunctionTrafficState(_Model):
    junction_id: str
    level: str                                   # LOW | MEDIUM | HIGH (TrafficMind's levels)
    score: float = Field(ge=0, le=1)
    predicted_level: Optional[str] = None        # only set when the forecast came from the trained model
    queue_length_m: float = Field(default=0.0, ge=0)
    queue_vehicles: int = Field(default=0, ge=0)
    mean_waiting_time_s: float = Field(default=0.0, ge=0)
    vehicle_count: int = Field(default=0, ge=0)
    current_phase: Optional[int] = None
    phase_remaining_s: Optional[float] = None
    requires_attention: bool = False


class TrafficState(_Model):
    timestamp: datetime = Field(default_factory=utc_now)
    sim_time_s: float = Field(ge=0)
    total_vehicles: int = Field(ge=0)
    halting_vehicles: int = Field(ge=0)
    mean_waiting_time_s: float = Field(ge=0)
    mean_speed_ratio: float = Field(ge=0, le=1)
    avg_queue_length_m: float = Field(default=0.0, ge=0)   # mean over roads that have a queue
    junctions: List[JunctionTrafficState] = Field(default_factory=list)
    edge_junction: Dict[str, str] = Field(default_factory=dict)   # road -> signalised junction it feeds
    edge_levels: Dict[str, str] = Field(default_factory=dict)
    edge_density_veh_per_km: Dict[str, float] = Field(default_factory=dict)
    edge_occupancy_pct: Dict[str, float] = Field(default_factory=dict)
    forecast_method: Optional[str] = None        # "ml" | "persistence"
    forecast_horizon_s: Optional[int] = None
    congested_junctions: List[str] = Field(default_factory=list)

    def junction(self, junction_id: str) -> Optional[JunctionTrafficState]:
        return next((j for j in self.junctions if j.junction_id == junction_id), None)


class EmergencyEvent(_Model):
    """Situation of one emergency vehicle (GreenCorridor's detection, route and intersection data)."""

    vehicle_id: str
    phase: EmergencyPhase = EmergencyPhase.DETECTED
    sim_time_s: float = Field(ge=0)
    timestamp: datetime = Field(default_factory=utc_now)
    road_id: Optional[str] = None
    speed_mps: Optional[float] = Field(default=None, ge=0)
    destination_edge: Optional[str] = None
    route_edges: List[str] = Field(default_factory=list)
    estimated_remaining_s: Optional[float] = None
    upcoming_tls: List[str] = Field(default_factory=list)       # signalised junctions ahead, nearest first
    upcoming_eta_s: Dict[str, float] = Field(default_factory=dict)
    upcoming_distance_m: Dict[str, float] = Field(default_factory=dict)
    active_priority_tls: List[str] = Field(default_factory=list)  # junctions with a granted priority request
    current_tls: Optional[str] = None
    detected_sim_time_s: Optional[float] = None
    journey_time_s: Optional[float] = None


class ParkingZoneState(_Model):
    zone_id: str
    name: str
    capacity: int = Field(gt=0)
    occupied: int = Field(ge=0)
    available: int = Field(ge=0)
    occupancy_pct: float = Field(ge=0, le=100)
    status: str                                   # OPEN | FULL
    predicted_occupancy_pct: Optional[float] = None
    demand_level: Optional[str] = None            # Low | Medium | High
    current_demand_level: Optional[str] = None    # derived from current SUMO occupancy, not a forecast
    edge_id: Optional[str] = None                 # road the zone is on (lane id without the lane suffix)


class ParkingRecommendation(_Model):
    rank: int = Field(ge=1)
    zone_id: str
    name: str
    available_spaces: int = Field(ge=0)
    distance_m: float = Field(ge=0)
    eta_seconds: Optional[float] = Field(default=None, ge=0)
    demand_level: str
    score: float
    reason: Optional[str] = None
    current_demand_level: Optional[str] = None
    distance_method: str = "straight_line"
    route_edges: List[str] = Field(default_factory=list)
    route_distance_m: Optional[float] = Field(default=None, ge=0)
    route_congestion_level: Optional[str] = None
    route_traffic_coverage_pct: Optional[float] = Field(default=None, ge=0, le=100)
    destination: Optional[str] = None
    edge_id: Optional[str] = None
    is_alternative: bool = False                  # recommended instead of a busier / nearer zone
    alternative_to: Optional[str] = None
    status: DecisionStatus = DecisionStatus.PROPOSED
    decision_reason: Optional[str] = None


class ParkingState(_Model):
    timestamp: datetime = Field(default_factory=utc_now)
    sim_time_s: float = Field(ge=0)
    total_capacity: int = Field(ge=0)
    total_occupied: int = Field(ge=0)
    total_available: int = Field(ge=0)
    overall_occupancy_pct: float = Field(ge=0, le=100)
    city_demand_level: Optional[str] = None
    current_demand_summary: Dict[str, int] = Field(default_factory=dict)
    zones: List[ParkingZoneState] = Field(default_factory=list)
    recommendations: List[ParkingRecommendation] = Field(default_factory=list)

    def zone(self, zone_id: str) -> Optional[ParkingZoneState]:
        return next((z for z in self.zones if z.zone_id == zone_id), None)


class VehicleSnapshot(_Model):
    """Live vehicle position and motion reported by TraCI."""

    vehicle_id: str
    sim_time_s: float = Field(ge=0)
    x: float
    y: float
    angle_deg: float
    speed_mps: float = Field(ge=0)
    road_id: Optional[str] = None
    lane_id: Optional[str] = None
    lane_position_m: Optional[float] = Field(default=None, ge=0)
    distance_travelled_m: float = Field(default=0.0, ge=0)
    waiting_time_s: float = Field(default=0.0, ge=0)
    vehicle_type: Optional[str] = None
    vehicle_class: Optional[str] = None
    is_emergency: bool = False
    route_edges: List[str] = Field(default_factory=list)
    route_index: Optional[int] = Field(default=None, ge=0)


class CityState(_Model):
    """The orchestrator's single shared picture of the city."""

    timestamp: datetime = Field(default_factory=utc_now)
    sim_time_s: float = Field(default=0.0, ge=0)
    simulation_running: bool = False
    traffic: Optional[TrafficState] = None
    emergencies: List[EmergencyEvent] = Field(default_factory=list)
    parking: Optional[ParkingState] = None
    agents: Dict[str, AgentStatus] = Field(default_factory=dict)
    locked_junctions: List[str] = Field(default_factory=list)     # under emergency priority
    last_decision_id: Optional[str] = None
    vehicles: List[VehicleSnapshot] = Field(default_factory=list)

    @property
    def active_emergencies(self) -> List[EmergencyEvent]:
        return [e for e in self.emergencies if e.phase != EmergencyPhase.ARRIVED]

    @property
    def emergency_active(self) -> bool:
        return bool(self.active_emergencies)

    def protected_junctions(self, lookahead: int = 2) -> List[str]:
        """Junctions that ordinary traffic optimisation must not touch: those with a granted priority
        request, the one being crossed, and the next ``lookahead`` signalised junctions on each route."""
        out: List[str] = []
        for e in self.active_emergencies:
            for tls in e.active_priority_tls + ([e.current_tls] if e.current_tls else []) + e.upcoming_tls[:lookahead]:
                if tls and tls not in out:
                    out.append(tls)
        return out


# --------------------------------------------------------------------------- #
# Signal actions, recommendations and decisions
# --------------------------------------------------------------------------- #
class ValidationSummary(_Model):
    outcome: ValidationOutcome
    rules_checked: List[str] = Field(default_factory=list)
    violations: List[str] = Field(default_factory=list)
    message: str = ""
    sim_time_s: float = Field(default=0.0, ge=0)


class SignalAction(_Model):
    """One proposed change to one traffic light. Nothing reaches SUMO unless ``status`` is APPROVED."""

    action_id: str = Field(default_factory=lambda: new_id("act"))
    tls_id: str
    kind: ActionKind
    purpose: ActionPurpose
    source_agent: AgentName
    priority: EventPriority
    created_sim_time_s: float = Field(ge=0)
    timestamp: datetime = Field(default_factory=utc_now)
    expected_phase_index: Optional[int] = Field(default=None, ge=0)   # phase the agent saw when it proposed
    duration_s: Optional[float] = Field(default=None, gt=0)           # new REMAINING time of the running phase
    green_plan: Dict[int, float] = Field(default_factory=dict)        # phase index -> green seconds
    vehicle_id: Optional[str] = None
    eta_s: Optional[float] = None
    request_id: Optional[str] = None
    urgency: Optional[str] = None                                     # TrafficMind priority: low|medium|high
    reason: str = ""
    status: DecisionStatus = DecisionStatus.PROPOSED
    validation: Optional[ValidationSummary] = None
    applied_sim_time_s: Optional[float] = None
    apply_error: Optional[str] = None

    @model_validator(mode="after")
    def _shape(self) -> "SignalAction":
        if self.kind == ActionKind.APPLY_GREEN_PLAN:
            if not self.green_plan:
                raise ValueError("APPLY_GREEN_PLAN needs a green_plan")
        elif self.duration_s is None:
            raise ValueError(f"{self.kind.value} needs duration_s")
        return self


class AgentRecommendation(_Model):
    """What one agent suggested in one cycle, already converted to orchestrator contracts."""

    recommendation_id: str = Field(default_factory=lambda: new_id("rec"))
    agent: AgentName
    sim_time_s: float = Field(ge=0)
    timestamp: datetime = Field(default_factory=utc_now)
    signal_actions: List[SignalAction] = Field(default_factory=list)
    parking: List[ParkingRecommendation] = Field(default_factory=list)
    summary: str = ""


class ConflictRecord(_Model):
    conflict_type: str                  # EMERGENCY_VS_TRAFFIC | SAME_JUNCTION | PARKING_VS_EMERGENCY | TRAFFIC_VS_PARKING
    rule: str                           # e.g. "P1_EMERGENCY_OVER_P2_TRAFFIC"
    winner: str
    loser: str
    entity: str                         # junction or zone id
    explanation: str


class OrchestratorDecision(_Model):
    decision_id: str = Field(default_factory=lambda: new_id("dec"))
    sim_time_s: float = Field(ge=0)
    timestamp: datetime = Field(default_factory=utc_now)
    governing_rule: str = "NO_ACTION"   # P1_EMERGENCY | P2_TRAFFIC | P3_PARKING | NO_ACTION
    signal_actions: List[SignalAction] = Field(default_factory=list)
    parking_recommendations: List[ParkingRecommendation] = Field(default_factory=list)
    conflicts: List[ConflictRecord] = Field(default_factory=list)
    reasons: List[str] = Field(default_factory=list)
    source_event_ids: List[str] = Field(default_factory=list)
    emergency_active: bool = False

    @property
    def counts(self) -> Dict[str, int]:
        out: Dict[str, int] = {}
        for a in self.signal_actions:
            out[a.status.value] = out.get(a.status.value, 0) + 1
        return out


class SystemMetrics(_Model):
    """Dashboard-ready measurements. ``None`` means "not measured", never a guess."""

    timestamp: datetime = Field(default_factory=utc_now)
    sim_time_s: float = Field(default=0.0, ge=0)
    mode: ControlMode = ControlMode.FULL
    avg_vehicle_waiting_time_s: Optional[float] = None
    avg_queue_length_m: Optional[float] = None
    avg_travel_time_s: Optional[float] = None
    vehicles_arrived: int = 0
    emergency_travel_time_s: Optional[float] = None
    emergency_priority_response_time_s: Optional[float] = None
    parking_occupancy_pct: Optional[float] = None
    parking_search_time_s: Optional[float] = None     # not measurable in this simulation (see README)
    decisions_accepted: int = 0
    decisions_rejected: int = 0
    decisions_deferred: int = 0
    decisions_superseded: int = 0
    orchestrator_latency_ms_avg: Optional[float] = None
    orchestrator_latency_ms_max: Optional[float] = None
    agent_availability_pct: Dict[str, float] = Field(default_factory=dict)
    steps: int = 0


# --------------------------------------------------------------------------- #
# Signal program information used by the safety validator (read from SUMO)
# --------------------------------------------------------------------------- #
class SignalPhaseInfo(_Model):
    index: int = Field(ge=0)
    state: str
    duration_s: float = Field(gt=0)
    kind: str                                    # green | yellow | all_red

    @field_validator("kind")
    @classmethod
    def _kind(cls, value: str) -> str:
        if value not in ("green", "yellow", "all_red"):
            raise ValueError("kind must be green, yellow or all_red")
        return value


class SignalProgramInfo(_Model):
    tls_id: str
    program_id: str = "0"
    phases: List[SignalPhaseInfo]

    @property
    def green_phase_indices(self) -> List[int]:
        return [p.index for p in self.phases if p.kind == "green"]

    @property
    def cycle_s(self) -> float:
        return sum(p.duration_s for p in self.phases)


class SignalLiveState(_Model):
    tls_id: str
    sim_time_s: float = Field(ge=0)
    phase_index: int = Field(ge=0)
    remaining_s: float = Field(ge=0)
    elapsed_s: Optional[float] = Field(default=None, ge=0)   # time already spent in the phase (SUMO's own figure)


def classify_phase_state(state: str) -> str:
    """green if any signal shows green, yellow if any shows yellow, otherwise all red."""
    if any(c in "Gg" for c in state):
        return "green"
    if any(c in "yY" for c in state):
        return "yellow"
    return "all_red"
