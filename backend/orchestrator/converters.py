"""Explicit conversion functions: agent outputs -> orchestrator contracts.

The three agents keep their own models (TrafficMind: Pydantic, GreenCorridor and ParkSense:
dataclasses wrapped in dicts). These functions are the only place that knows both vocabularies.
They take the agents' JSON-ready dicts (the documented public outputs) and never invent data: a
missing optional field stays ``None``.
"""

from __future__ import annotations

import logging
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence

from pydantic import ValidationError

from .exceptions import SchemaConversionError
from .schemas import (
    ActionKind,
    ActionPurpose,
    AgentName,
    EmergencyEvent,
    EmergencyPhase,
    EventPriority,
    EventType,
    JunctionTrafficState,
    OrchestratorEvent,
    ParkingRecommendation,
    ParkingState,
    ParkingZoneState,
    SignalAction,
    SignalLiveState,
    TrafficState,
)

logger = logging.getLogger(__name__)

StagePhaseLookup = Callable[[str], Mapping[int, int]]   # junction id -> {stage_id: green phase index}


def _check_ok(payload: Any, what: str) -> Mapping[str, Any]:
    if not isinstance(payload, Mapping):
        raise SchemaConversionError(f"{what}: expected a dict, got {type(payload).__name__}")
    if payload.get("status") == "error":
        raise SchemaConversionError(f"{what}: agent error {payload.get('code')}: {payload.get('message')}")
    return payload


# --------------------------------------------------------------------------- #
# TrafficMind
# --------------------------------------------------------------------------- #
def traffic_state_from_agent(
    status: Mapping[str, Any],
    congestion: Mapping[str, Any],
    prediction: Optional[Mapping[str, Any]] = None,
) -> TrafficState:
    """TrafficMind's three report dicts -> :class:`TrafficState`.

    A forecast is only attached when TrafficMind says it came from the trained model
    (``method == "ml"``); a ``persistence`` forecast means "no change" and is not a prediction."""
    status = _check_ok(status, "traffic status")
    congestion = _check_ok(congestion, "congestion report")
    try:
        net = status["network"]
        edges = status.get("edges", [])
        status_junctions = {j["junction_id"]: j for j in status.get("junctions", [])}
        queues = [e["queue_length_m"] for e in edges if e.get("queue_length_m", 0) > 0]
        predicted: Dict[str, str] = {}
        method = horizon = None
        if prediction is not None and prediction.get("status", "ok") == "ok":
            method, horizon = prediction.get("method"), prediction.get("horizon_s")
            if method == "ml":
                predicted = {p["junction_id"]: p["predicted_level"] for p in prediction.get("predictions", [])}
        junctions: List[JunctionTrafficState] = []
        for j in congestion.get("junctions", []):
            sj = status_junctions.get(j["junction_id"], {})
            junctions.append(JunctionTrafficState(
                junction_id=j["junction_id"], level=j["level"], score=j["score"],
                predicted_level=predicted.get(j["junction_id"]),
                queue_length_m=j.get("max_queue_length_m", 0.0), queue_vehicles=j.get("queue_length_veh", 0),
                mean_waiting_time_s=j.get("mean_waiting_time_s", 0.0), vehicle_count=j.get("vehicle_count", 0),
                current_phase=sj.get("current_phase"), phase_remaining_s=sj.get("phase_remaining_s"),
                requires_attention=bool(j.get("requires_attention", False)),
            ))
        edge_levels = {
            edge["edge_id"]: str(edge["level"])
            for edge in congestion.get("edges", [])
            if edge.get("edge_id") is not None and edge.get("level") is not None
        }
        edge_density = {
            edge["edge_id"]: float(edge["density_veh_per_km"])
            for edge in edges
            if edge.get("edge_id") is not None and edge.get("density_veh_per_km") is not None
        }
        edge_occupancy = {
            edge["edge_id"]: float(edge["occupancy_pct"])
            for edge in edges
            if edge.get("edge_id") is not None and edge.get("occupancy_pct") is not None
        }
        return TrafficState(
            sim_time_s=status["timestamp_s"],
            total_vehicles=net["total_vehicles"], halting_vehicles=net["halting_vehicles"],
            mean_waiting_time_s=net["mean_waiting_time_s"], mean_speed_ratio=net["mean_speed_ratio"],
            avg_queue_length_m=(sum(queues) / len(queues)) if queues else 0.0,
            junctions=junctions,
            edge_junction={e["edge_id"]: e["junction_id"] for e in edges if e.get("junction_id")},
            edge_levels=edge_levels,
            edge_density_veh_per_km=edge_density,
            edge_occupancy_pct=edge_occupancy,
            forecast_method=method, forecast_horizon_s=horizon,
            congested_junctions=[j.junction_id for j in junctions if j.level == "HIGH"],
        )
    except (KeyError, TypeError, ValidationError) as exc:
        raise SchemaConversionError(f"traffic state conversion failed: {exc}") from exc


def traffic_events_from_agent(
    congestion: Mapping[str, Any], prediction: Optional[Mapping[str, Any]], sim_time_s: float,
) -> List[OrchestratorEvent]:
    """New congestion alerts and (model-based) early warnings -> events."""
    events: List[OrchestratorEvent] = []
    for alert in congestion.get("alerts", []):
        if alert.get("entity_type") != "junction" or not alert.get("is_new"):
            continue
        events.append(OrchestratorEvent(
            event_type=EventType.TRAFFIC_CONGESTION, source_agent=AgentName.TRAFFIC_MIND,
            priority=EventPriority.P2_TRAFFIC, sim_time_s=sim_time_s,
            dedupe_key=f"cong:{alert['entity_id']}:{alert['level']}", payload=dict(alert)))
    if prediction and prediction.get("status", "ok") == "ok" and prediction.get("method") == "ml":
        for warn in prediction.get("early_warnings", []):
            events.append(OrchestratorEvent(
                event_type=EventType.TRAFFIC_PREDICTION_ALERT, source_agent=AgentName.TRAFFIC_MIND,
                priority=EventPriority.P2_TRAFFIC, sim_time_s=sim_time_s,
                dedupe_key=f"pred:{warn['junction_id']}:{warn['predicted_level']}",
                payload={**warn, "horizon_s": prediction.get("horizon_s")}))
    return events


def signal_actions_from_traffic_mind(
    advice: Mapping[str, Any],
    status: Mapping[str, Any],
    stage_phase: StagePhaseLookup,
    sim_time_s: float,
) -> List[SignalAction]:
    """TrafficMind's ``generate_signal_recommendation()`` -> :class:`SignalAction` list.

    * ``rebalance``            -> APPLY_GREEN_PLAN keyed by SUMO *phase index* (stage ids translated with
                                  ``stage_phase``, which reads TrafficMind's own program model).
    * ``extend_green``         -> EXTEND_GREEN with the new remaining time (live remaining + extend_s).
    * ``end_green_early``      -> END_GREEN_EARLY (1 s remaining, as TrafficMind's own harness does).
    Recommendations whose own safety block is not ``validated`` are skipped."""
    advice = _check_ok(advice, "signal recommendation")
    remaining = {j["junction_id"]: j.get("phase_remaining_s") for j in status.get("junctions", [])}
    actions: List[SignalAction] = []
    for rec in advice.get("recommendations", []):
        jid = rec["junction_id"]
        if not rec.get("safety", {}).get("validated", False):
            logger.warning("TrafficMind recommendation for %s is not marked validated; skipped", jid)
            continue
        common = dict(tls_id=jid, source_agent=AgentName.TRAFFIC_MIND, priority=EventPriority.P2_TRAFFIC,
                      purpose=ActionPurpose.TRAFFIC_OPTIMIZATION, created_sim_time_s=sim_time_s,
                      expected_phase_index=rec.get("current_phase"), urgency=rec.get("priority"))
        try:
            if rec.get("action") == "rebalance":
                mapping = stage_phase(jid)
                plan = {int(mapping[s["stage_id"]]): float(s["recommended_green_s"]) for s in rec["stages"]}
                moved = sum(abs(s.get("change_s", 0.0)) for s in rec["stages"])
                actions.append(SignalAction(
                    kind=ActionKind.APPLY_GREEN_PLAN, green_plan=plan,
                    reason=f"{rec.get('reason', '')} (total green moved: {moved:g} s)", **common))
            immediate = rec.get("immediate", {})
            action = immediate.get("action")
            if action == "extend_green" and remaining.get(jid) is not None:
                actions.append(SignalAction(
                    kind=ActionKind.EXTEND_GREEN,
                    duration_s=float(remaining[jid]) + float(immediate["extend_s"]),
                    reason=immediate.get("reason", ""), **common))
            elif action == "end_green_early":
                actions.append(SignalAction(
                    kind=ActionKind.END_GREEN_EARLY, duration_s=1.0, reason=immediate.get("reason", ""), **common))
        except (KeyError, TypeError, ValueError, ValidationError) as exc:
            logger.warning("Could not convert TrafficMind recommendation for %s: %s", jid, exc)
    return actions


# --------------------------------------------------------------------------- #
# GreenCorridor
# --------------------------------------------------------------------------- #
_GRANTED = {"GRANTED_EXTENDING", "GRANTED_TRUNCATING", "ACTIVE_GREEN"}


def emergency_event_from_agent(
    vehicle: Mapping[str, Any],
    intersections: Optional[Mapping[str, Any]],
    requests: Sequence[Mapping[str, Any]],
    sim_time_s: float,
    detected_sim_time_s: Optional[float] = None,
    route: Optional[Mapping[str, Any]] = None,
    journey_time_s: Optional[float] = None,
) -> EmergencyEvent:
    """GreenCorridor vehicle state (+ intersection status, priority requests, route) -> :class:`EmergencyEvent`."""
    try:
        vid = vehicle["vehicle_id"]
        mine = [r for r in requests if r.get("vehicle_id") == vid]
        active = [r["tls_id"] for r in mine if r.get("state") in _GRANTED]
        upcoming: List[Mapping[str, Any]] = list((intersections or {}).get("upcoming", []) or [])
        nxt = (intersections or {}).get("next_intersection")
        if nxt and all(u.get("tls_id") != nxt.get("tls_id") for u in upcoming):
            upcoming.insert(0, nxt)
        status = vehicle.get("status", "DETECTED")
        if status == "ARRIVED":
            phase = EmergencyPhase.ARRIVED
        elif active:
            phase = EmergencyPhase.PRIORITY_ACTIVE
        elif status in ("EN_ROUTE", "ROUTE_PLANNED") or vehicle.get("speed_mps", 0) > 0:
            phase = EmergencyPhase.EN_ROUTE
        else:
            phase = EmergencyPhase.DETECTED
        return EmergencyEvent(
            vehicle_id=vid, phase=phase, sim_time_s=sim_time_s, road_id=vehicle.get("road_id"),
            speed_mps=vehicle.get("speed_mps"), destination_edge=vehicle.get("destination_edge"),
            route_edges=list((route or {}).get("edges") or vehicle.get("route_edges") or []),
            estimated_remaining_s=(route or {}).get("estimated_travel_time_s"),
            upcoming_tls=[u["tls_id"] for u in upcoming],
            upcoming_eta_s={u["tls_id"]: float(u["eta_s"]) for u in upcoming if u.get("eta_s") is not None},
            upcoming_distance_m={u["tls_id"]: float(u["distance_m"]) for u in upcoming if u.get("distance_m") is not None},
            active_priority_tls=active, current_tls=(intersections or {}).get("current_intersection"),
            detected_sim_time_s=detected_sim_time_s, journey_time_s=journey_time_s)
    except (KeyError, TypeError, ValidationError) as exc:
        raise SchemaConversionError(f"emergency state conversion failed: {exc}") from exc


def signal_action_from_priority_call(
    tls_id: str, seconds: float, live: SignalLiveState, request: Optional[Mapping[str, Any]],
    vehicle_id: Optional[str], sim_time_s: float,
) -> SignalAction:
    """One captured ``setPhaseDuration(tls_id, seconds)`` of GreenCorridor -> :class:`SignalAction`.

    The kind is derived from the live phase: more remaining time than now = EXTEND_GREEN, less =
    TRUNCATE_GREEN, and a request already marked RESTORED = RESTORE_PHASE."""
    state = (request or {}).get("state")
    if state == "RESTORED":
        kind, purpose = ActionKind.RESTORE_PHASE, ActionPurpose.RESTORE_NORMAL
    elif seconds > live.remaining_s + 1e-9:
        kind, purpose = ActionKind.EXTEND_GREEN, ActionPurpose.EMERGENCY_PRIORITY
    else:
        kind, purpose = ActionKind.TRUNCATE_GREEN, ActionPurpose.EMERGENCY_PRIORITY
    reason = ""
    if request and request.get("actions"):
        reason = request["actions"][-1].get("reason", "")
    return SignalAction(
        tls_id=tls_id, kind=kind, purpose=purpose, source_agent=AgentName.GREEN_CORRIDOR,
        priority=EventPriority.P1_EMERGENCY, created_sim_time_s=sim_time_s,
        expected_phase_index=live.phase_index, duration_s=float(seconds), vehicle_id=vehicle_id,
        eta_s=(request or {}).get("eta_s"), request_id=(request or {}).get("request_id"),
        reason=reason or "GreenCorridor signal priority request")


def emergency_events_for_requests(
    requests: Sequence[Mapping[str, Any]], seen_request_ids: set, sim_time_s: float,
) -> List[OrchestratorEvent]:
    """New priority requests -> SIGNAL_PRIORITY_REQUEST; newly RESTORED -> PRIORITY_RELEASED."""
    events: List[OrchestratorEvent] = []
    for r in requests:
        rid = r.get("request_id")
        if rid and (rid, "req") not in seen_request_ids:
            seen_request_ids.add((rid, "req"))
            events.append(OrchestratorEvent(
                event_type=EventType.SIGNAL_PRIORITY_REQUEST, source_agent=AgentName.GREEN_CORRIDOR,
                priority=EventPriority.P1_EMERGENCY, sim_time_s=sim_time_s,
                dedupe_key=f"prio:{rid}", payload={k: r.get(k) for k in (
                    "request_id", "vehicle_id", "tls_id", "eta_s", "state", "current_phase_index")}))
        if rid and r.get("state") == "RESTORED" and (rid, "rel") not in seen_request_ids:
            seen_request_ids.add((rid, "rel"))
            events.append(OrchestratorEvent(
                event_type=EventType.PRIORITY_RELEASED, source_agent=AgentName.GREEN_CORRIDOR,
                priority=EventPriority.P1_EMERGENCY, sim_time_s=sim_time_s,
                dedupe_key=f"rel:{rid}", payload={k: r.get(k) for k in ("request_id", "vehicle_id", "tls_id", "state")}))
    return events


# --------------------------------------------------------------------------- #
# ParkSense
# --------------------------------------------------------------------------- #
def _edge_of_lane(lane: Optional[str]) -> Optional[str]:
    return lane.rsplit("_", 1)[0] if lane else None


def parking_state_from_agent(
    analytics: Mapping[str, Any], zone_lanes: Mapping[str, str], sim_time_s: float,
    recommendations: Sequence[ParkingRecommendation] = (),
) -> ParkingState:
    """ParkSense ``get_parking_analytics()`` (per-zone status + prediction) -> :class:`ParkingState`."""
    try:
        zones = []
        for z in analytics["zones"]:
            zones.append(ParkingZoneState(
                zone_id=z["zone_id"], name=z["name"], capacity=z["capacity"], occupied=z["occupied"],
                available=z["available"], occupancy_pct=z["occupancy_pct"], status=z["status"],
                predicted_occupancy_pct=z.get("predicted_occupancy_pct"),
                demand_level=z.get("demand_level") if z.get("demand_level") != "Unknown" else None,
                current_demand_level=z.get("current_demand_level"),
                edge_id=_edge_of_lane(zone_lanes.get(z["zone_id"]))))
        return ParkingState(
            sim_time_s=sim_time_s, total_capacity=analytics["total_capacity"],
            total_occupied=analytics["total_occupied"], total_available=analytics["total_available"],
            overall_occupancy_pct=analytics["overall_occupancy_pct"],
            city_demand_level=analytics.get("city_demand_level"),
            current_demand_summary=analytics.get("current_demand_summary", {}),
            zones=zones, recommendations=list(recommendations))
    except (KeyError, TypeError, ValidationError) as exc:
        raise SchemaConversionError(f"parking state conversion failed: {exc}") from exc


def parking_recommendations_from_agent(
    result: Mapping[str, Any], zone_lanes: Mapping[str, str],
    zone_xy: Optional[Mapping[str, Sequence[float]]] = None, high_occupancy_pct: float = 80.0,
    state: Optional[ParkingState] = None,
) -> List[ParkingRecommendation]:
    """ParkSense ``recommend_parking()`` -> ranked :class:`ParkingRecommendation` list.

    The recommendation is marked an *alternative* when the zone nearest to the destination is full or
    heavily occupied/expected to be in high demand and ParkSense ranks a different zone first. The
    nearest zone is computed from the zone coordinates and the destination ParkSense returned."""
    try:
        dest = result.get("destination") or {}
        dest_name = dest.get("name")
        nearest = None
        if zone_xy and "x" in dest and "y" in dest:
            nearest = min(zone_xy, key=lambda z: (zone_xy[z][0] - dest["x"]) ** 2 + (zone_xy[z][1] - dest["y"]) ** 2)
        busy = False
        if nearest and state and state.zone(nearest):
            nz = state.zone(nearest)
            busy = nz.status == "FULL" or nz.occupancy_pct >= high_occupancy_pct or nz.demand_level == "High"
        out: List[ParkingRecommendation] = []
        for r in result.get("recommendations", []):
            alt = bool(busy and nearest and r["zone_id"] != nearest and r["rank"] == 1)
            out.append(ParkingRecommendation(
                rank=r["rank"], zone_id=r["zone_id"], name=r["name"], available_spaces=r["available_spaces"],
                distance_m=r["distance_m"], eta_seconds=r["eta_seconds"], demand_level=r["demand_level"],
                score=r["score"], reason=r.get("reason"), destination=dest_name,
                current_demand_level=r.get("current_demand_level"),
                distance_method=r.get("distance_method", "straight_line"),
                route_edges=r.get("route_edges", []), route_distance_m=r.get("route_distance_m"),
                route_congestion_level=r.get("route_congestion_level"),
                route_traffic_coverage_pct=r.get("route_traffic_coverage_pct"),
                edge_id=_edge_of_lane(zone_lanes.get(r["zone_id"])),
                is_alternative=alt, alternative_to=nearest if alt else None))
        return out
    except (KeyError, TypeError, ValidationError) as exc:
        raise SchemaConversionError(f"parking recommendation conversion failed: {exc}") from exc


def parking_events_from_states(
    previous: Optional[ParkingState], current: ParkingState, high_occupancy_pct: float,
    alerted: set,
) -> List[OrchestratorEvent]:
    """Occupancy changes and (edge-triggered) demand alerts. ``alerted`` holds ``(zone, level)`` pairs
    already announced so a zone that stays busy produces one alert, not one per sample."""
    events: List[OrchestratorEvent] = []
    prev = {z.zone_id: z for z in previous.zones} if previous else {}
    for z in current.zones:
        old = prev.get(z.zone_id)
        if old is not None and (old.occupied != z.occupied or old.status != z.status):
            events.append(OrchestratorEvent(
                event_type=EventType.PARKING_OCCUPANCY_CHANGE, source_agent=AgentName.PARK_SENSE,
                priority=EventPriority.P3_PARKING, sim_time_s=current.sim_time_s,
                dedupe_key=f"occ:{z.zone_id}:{z.occupied}:{z.status}",
                payload={"zone_id": z.zone_id, "before": old.occupied, "after": z.occupied,
                         "capacity": z.capacity, "status": z.status}))
        if old is not None and old.status != "FULL" and z.status == "FULL":
            events.append(OrchestratorEvent(
                event_type=EventType.PARKING_ZONE_FULL, source_agent=AgentName.PARK_SENSE,
                priority=EventPriority.P3_PARKING, sim_time_s=current.sim_time_s,
                dedupe_key=f"full:{z.zone_id}:{current.sim_time_s:g}",
                payload={"zone_id": z.zone_id, "occupied": z.occupied, "capacity": z.capacity}))
        if old is not None and z.available > old.available:
            events.append(OrchestratorEvent(
                event_type=EventType.PARKING_AVAILABILITY_INCREASED, source_agent=AgentName.PARK_SENSE,
                priority=EventPriority.P3_PARKING, sim_time_s=current.sim_time_s,
                dedupe_key=f"available:{z.zone_id}:{z.available}:{current.sim_time_s:g}",
                payload={"zone_id": z.zone_id, "before": old.available, "after": z.available,
                         "vehicle_capacity": z.capacity}))
        high = z.occupancy_pct >= high_occupancy_pct or z.demand_level == "High"
        marker = (z.zone_id, "HIGH")
        if high and marker not in alerted:
            alerted.add(marker)
            events.append(OrchestratorEvent(
                event_type=EventType.PARKING_DEMAND_ALERT, source_agent=AgentName.PARK_SENSE,
                priority=EventPriority.P3_PARKING, sim_time_s=current.sim_time_s,
                dedupe_key=f"demand:{z.zone_id}:HIGH",
                payload={"zone_id": z.zone_id, "occupancy_pct": z.occupancy_pct,
                         "predicted_occupancy_pct": z.predicted_occupancy_pct, "demand_level": z.demand_level}))
        elif not high:
            alerted.discard(marker)
    return events
