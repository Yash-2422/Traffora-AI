"""Dashboard contract: translates the orchestrator's own models into the JSON shapes the web dashboard consumes.

Nothing is invented here. Every value is copied or derived from a field of the orchestrator's models; anything the
backend does not measure is ``None`` (the dashboard shows "Not available"). Enum values the dashboard has no
equivalent for are passed through unchanged.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from .schemas import (ActionKind, AgentStatus, CityState, DecisionStatus, EmergencyEvent, EventPriority,
                      OrchestratorDecision, OrchestratorEvent, ParkingRecommendation, ParkingState, SignalAction,
                      SystemMetrics, TrafficState, ValidationOutcome)

_EVENT_TYPE = {"TRAFFIC_CONGESTION": "CONGESTION_DETECTED", "TRAFFIC_PREDICTION_ALERT": "CONGESTION_PREDICTED",
               "PARKING_OCCUPANCY_CHANGE": "PARKING_OCCUPANCY_CHANGED",
               "PARKING_VEHICLE_ENTERED": "PARKING_VEHICLE_ENTERED",
               "PARKING_VEHICLE_LEFT": "PARKING_VEHICLE_LEFT",
               "PARKING_ZONE_FULL": "PARKING_ZONE_FULL",
               "PARKING_AVAILABILITY_INCREASED": "PARKING_AVAILABILITY_INCREASED",
               "PARKING_RECOMMENDATION_GENERATED": "PARKING_RECOMMENDATION_GENERATED"}
_DECISION_TYPE = {"P1_EMERGENCY": "EMERGENCY_PRIORITY", "P2_TRAFFIC": "TRAFFIC_OPTIMIZATION",
                  "P3_PARKING": "PARKING_RECOMMENDATION"}
_HEALTH = {"UNINITIALIZED": "INITIALIZING", "UNAVAILABLE": "FAILED"}
_LEVEL_RANK = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}

PRIORITY_DEFINITIONS = [
    {"priority": 1, "name": "P1_EMERGENCY", "label": "Emergency priority", "agent": "green_corridor"},
    {"priority": 2, "name": "P2_TRAFFIC", "label": "Traffic optimisation", "agent": "traffic_mind"},
    {"priority": 3, "name": "P3_PARKING", "label": "Parking recommendations (advisory)", "agent": "park_sense"},
]


def _rank(priority: Any) -> int:
    value = getattr(priority, "value", priority)
    return {"P1_EMERGENCY": 1, "P2_TRAFFIC": 2, "P3_PARKING": 3}.get(value, 3)


def event(e: OrchestratorEvent) -> Dict[str, Any]:
    et = e.event_type.value
    return {"event_id": e.event_id, "event_type": _EVENT_TYPE.get(et, et), "source_agent": e.source_agent.value,
            "timestamp_s": e.sim_time_s, "priority": _rank(e.priority), "priority_name": e.priority.value,
            "payload": e.payload, "status": e.status.value, "created_at": e.timestamp.isoformat(),
            "processed_at": None if e.processed_sim_time_s is None else f"sim:{e.processed_sim_time_s}",
            "error": e.error, "dedupe_key": e.dedupe_key}


def agent(a: AgentStatus) -> Dict[str, Any]:
    h = a.health.value
    return {"agent": a.agent.value, "health": _HEALTH.get(h, h), "available": a.available,
            "message": a.last_error or ("operating normally" if a.available else h.lower()),
            "last_update_s": a.last_success_sim_time_s, "latency_ms": None,
            "details": {"calls_ok": a.calls_ok, "calls_failed": a.calls_failed}}


def traffic(t: Optional[TrafficState]) -> Optional[Dict[str, Any]]:
    if t is None:
        return None
    levels = {j.junction_id: j.level for j in t.junctions}
    worst = max(levels.values(), key=lambda lv: _LEVEL_RANK.get(lv, -1), default="LOW")
    return {"timestamp_s": t.sim_time_s, "vehicle_count": t.total_vehicles, "average_speed_mps": None,
            "mean_speed_ratio": t.mean_speed_ratio, "halting_vehicles": t.halting_vehicles,
            "average_waiting_time_s": t.mean_waiting_time_s, "average_queue_length_m": t.avg_queue_length_m,
            "congestion_level": worst, "congested_junctions": t.congested_junctions, "junction_levels": levels,
            "junctions": [j.model_dump(mode="json") for j in t.junctions],
            "edge_levels": t.edge_levels,
            "edge_density_veh_per_km": t.edge_density_veh_per_km,
            "edge_occupancy_pct": t.edge_occupancy_pct,
            "forecast_method": t.forecast_method, "forecast_horizon_s": t.forecast_horizon_s, "source": "traffic_mind"}


def emergency(e: EmergencyEvent) -> Dict[str, Any]:
    etas = e.upcoming_eta_s or {}
    dists = e.upcoming_distance_m or {}
    nxt = e.upcoming_tls[0] if e.upcoming_tls else None
    return {"event_id": f"{e.vehicle_id}@{e.sim_time_s:g}", "vehicle_id": e.vehicle_id, "timestamp_s": e.sim_time_s,
            "tls_id": e.current_tls or nxt, "distance_m": dists.get(nxt) if nxt else None,
            "eta_s": etas.get(nxt) if nxt else None, "route": e.route_edges, "status": e.phase.value, "priority": 1,
            "road_id": e.road_id, "destination_edge": e.destination_edge, "speed_mps": e.speed_mps,
            "current_tls": e.current_tls, "upcoming_tls": e.upcoming_tls, "upcoming_eta_s": etas,
            "upcoming_distance_m": dists, "active_priority_tls": e.active_priority_tls,
            "journey_time_s": e.journey_time_s, "estimated_remaining_s": e.estimated_remaining_s}


def parking(p: Optional[ParkingState]) -> Optional[Dict[str, Any]]:
    if p is None:
        return None
    return {"timestamp_s": p.sim_time_s, "zones": [z.model_dump(mode="json") for z in p.zones],
            "total_capacity": p.total_capacity, "total_occupied": p.total_occupied,
            "total_available": p.total_available, "overall_occupancy_pct": p.overall_occupancy_pct,
            "city_demand_level": p.city_demand_level,
            "current_demand_summary": p.current_demand_summary,
            "recommendations": [r.model_dump(mode="json") for r in p.recommendations]}


def _action_type(kind: ActionKind) -> str:
    return "RESTORE_SIGNAL" if kind == ActionKind.RESTORE_PHASE else "SET_PHASE_DURATION"


def signal_action(a: SignalAction) -> Dict[str, Any]:
    v = a.validation
    return {"action_id": a.action_id, "tls_id": a.tls_id, "action_type": _action_type(a.kind), "kind": a.kind.value,
            "purpose": a.purpose.value, "duration_s": a.duration_s, "green_plan": {str(k): x for k, x in a.green_plan.items()},
            "phase_index": a.expected_phase_index, "reason": a.reason, "source_agent": a.source_agent.value,
            "created_at_s": a.created_sim_time_s, "emergency_vehicle_id": a.vehicle_id, "eta_s": a.eta_s,
            "urgency": a.urgency, "status": a.status.value, "applied_at_s": a.applied_sim_time_s,
            "apply_error": a.apply_error,
            "validation": None if v is None else {"outcome": v.outcome.value, "rules_checked": v.rules_checked,
                                                  "violations": v.violations, "message": v.message}}


def parking_recommendation(r: ParkingRecommendation, zones: Dict[str, Any]) -> Dict[str, Any]:
    z = zones.get(r.zone_id)
    return {"zone_id": r.zone_id, "name": r.name, "score": r.score, "available": r.available_spaces,
            "occupancy_pct": z.occupancy_pct if z else None, "reason": r.reason or r.decision_reason or "",
            "rank": r.rank, "distance_m": r.distance_m, "eta_seconds": r.eta_seconds, "demand_level": r.demand_level,
            "current_demand_level": r.current_demand_level, "distance_method": r.distance_method,
            "route_edges": r.route_edges, "route_distance_m": r.route_distance_m,
            "route_congestion_level": r.route_congestion_level,
            "route_traffic_coverage_pct": r.route_traffic_coverage_pct,
            "is_alternative": r.is_alternative, "alternative_to": r.alternative_to, "status": r.status.value}


def _validation_summary(d: OrchestratorDecision) -> Optional[Dict[str, Any]]:
    checked = [a for a in d.signal_actions if a.validation is not None]
    if not checked:
        return None
    outcomes = [a.validation.outcome for a in checked]
    if ValidationOutcome.REJECT in outcomes:
        status, valid = "REJECTED", False
    elif ValidationOutcome.DEFER in outcomes:
        status, valid = "DEFERRED", False
    else:
        status, valid = "VALID", True
    reasons = [f"{a.kind.value} on {a.tls_id}: {a.validation.message or a.validation.outcome.value}" for a in checked]
    return {"valid": valid, "status": status, "reasons": reasons, "checked_at_s": max(a.validation.sim_time_s for a in checked)}


def decision(d: OrchestratorDecision, zones: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    zones = zones or {}
    rule = d.governing_rule
    applied = any(a.status == DecisionStatus.APPLIED for a in d.signal_actions)
    rejected = [a for a in d.signal_actions if a.status == DecisionStatus.REJECTED]
    sources = {a.source_agent.value for a in d.signal_actions}
    src = next(iter(sources)) if len(sources) == 1 else ("park_sense" if d.parking_recommendations and not sources else None)
    counts: Dict[str, int] = {}
    for a in d.signal_actions:
        counts[a.status.value] = counts.get(a.status.value, 0) + 1
    return {"decision_id": d.decision_id, "timestamp_s": d.sim_time_s, "decision_type": _DECISION_TYPE.get(rule, "NO_ACTION"),
            "governing_rule": rule, "priority": _rank(rule), "source_agent": src,
            "signal_actions": [signal_action(a) for a in d.signal_actions],
            "parking_recommendations": [parking_recommendation(r, zones) for r in d.parking_recommendations],
            "explanation": "; ".join(d.reasons), "validation": _validation_summary(d), "applied": applied,
            "rejected_reason": "; ".join(a.validation.message for a in rejected if a.validation) or None,
            "metadata": {"emergency_active": d.emergency_active, "action_status_counts": counts,
                         "conflicts": [c.model_dump(mode="json") for c in d.conflicts],
                         "source_event_ids": d.source_event_ids}}


def _zone_map(city: CityState) -> Dict[str, Any]:
    return {z.zone_id: z for z in city.parking.zones} if city.parking else {}


def city_state(city: CityState, latest: Optional[OrchestratorDecision], signals: Optional[Dict[str, Any]] = None,
               signal_history: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    return {"timestamp_s": city.sim_time_s, "simulation_running": city.simulation_running,
            "traffic": traffic(city.traffic), "emergency_vehicles": [emergency(e) for e in city.emergencies],
            "parking": parking(city.parking), "agents": [agent(a) for a in city.agents.values()],
            "latest_decision": decision(latest, _zone_map(city)) if latest else None,
            "locked_junctions": city.locked_junctions, "signals": signals or {},
            "signal_history": signal_history or [],
            "vehicles": [v.model_dump(mode="json") for v in city.vehicles]}


def applied_without_valid_validation(decisions: List[OrchestratorDecision]) -> int:
    """Signal actions that reached SUMO without an ACCEPT validation. Must be 0 (counted over retained decisions)."""
    return sum(1 for d in decisions for a in d.signal_actions
               if a.status == DecisionStatus.APPLIED and (a.validation is None or a.validation.outcome != ValidationOutcome.ACCEPT))


def metrics(m: SystemMetrics, departed: int, safety: Dict[str, Any], green_audit: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    avail = m.agent_availability_pct or {}
    return {"simulation_time_s": m.sim_time_s, "steps": m.steps, "mode": m.mode.value, "vehicles_departed": departed,
            "vehicles_arrived": m.vehicles_arrived, "average_waiting_time_s": m.avg_vehicle_waiting_time_s,
            "average_queue_length_m": m.avg_queue_length_m, "average_travel_time_s": m.avg_travel_time_s,
            "emergency_vehicle_travel_time_s": m.emergency_travel_time_s,
            "emergency_priority_response_time_s": m.emergency_priority_response_time_s,
            "parking_occupancy_pct": m.parking_occupancy_pct, "parking_search_time_s": m.parking_search_time_s,
            "accepted_decisions": m.decisions_accepted, "rejected_decisions": m.decisions_rejected,
            "deferred_decisions": m.decisions_deferred, "superseded_decisions": m.decisions_superseded,
            "orchestrator_processing_latency_ms": m.orchestrator_latency_ms_avg,
            "orchestrator_latency_ms_max": m.orchestrator_latency_ms_max,
            "agent_availability_pct": round(sum(avail.values()) / len(avail), 2) if avail else None,
            "agent_availability": avail, "safety": safety, "green_audit": green_audit,
            "notes": ["parking_search_time_s is not measurable in this scenario"] if m.parking_search_time_s is None else []}