"""Deterministic, explainable decision engine.

Priority rules (applied in this order, every time, with no randomness):

P1  Emergency vehicle safety. GreenCorridor's signal requests are carried forward first. Every
    junction that has a granted request, is being crossed, or is among the next
    ``emergency_lookahead_intersections`` on an ambulance route is *locked*: TrafficMind actions for it
    lose the conflict (SUPERSEDED). The lock is held ``post_release_hold_s`` after the vehicle clears.
P2  Traffic congestion. TrafficMind actions are used only if they are worth acting on (priority medium
    or high, and for plans a minimum amount of green moved), are not on a locked junction, are not in
    the junction's cooldown (no needless switching) and do not clash with another action for the
    same junction in the same round.
P3  Parking. ParkSense recommendations never touch signals. They are filtered so they do not send
    drivers onto the emergency route (PARKING_VS_EMERGENCY) or into a junction that is already
    HIGH congested when a good alternative exists (TRAFFIC_VS_PARKING).

The engine proposes; it does not validate or apply. The safety validator and the simulation
coordinator do that afterwards. No language model is involved anywhere in this module.
"""

from __future__ import annotations

import logging
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

from .config import DecisionConfig
from .schemas import (
    ActionKind,
    ActionPurpose,
    AgentName,
    AgentRecommendation,
    CityState,
    ConflictRecord,
    DecisionStatus,
    OrchestratorDecision,
    OrchestratorEvent,
    ParkingRecommendation,
    SignalAction,
)

logger = logging.getLogger(__name__)


class DecisionEngine:
    def __init__(self, config: Optional[DecisionConfig] = None) -> None:
        self.config = config or DecisionConfig()
        self._last_change_s: Dict[str, float] = {}       # tls -> sim time of last applied ordinary change
        self._release_until_s: Dict[str, float] = {}     # tls -> end of the post-release hold
        self._was_active: Dict[str, bool] = {}

    # ------------------------------------------------------------------ #
    def notify_applied(self, action: SignalAction, sim_time_s: float) -> None:
        """Called by the orchestrator once an action reached SUMO (drives the cooldown)."""
        if action.purpose == ActionPurpose.TRAFFIC_OPTIMIZATION:
            self._last_change_s[action.tls_id] = sim_time_s

    def locked_junctions(self, city: CityState, sim_time_s: float) -> List[str]:
        """Junctions that ordinary optimisation must leave alone right now."""
        cfg = self.config
        protected = city.protected_junctions(cfg.emergency_lookahead_intersections)
        for tls in protected:
            self._release_until_s[tls] = sim_time_s + cfg.post_release_hold_s
        held = [t for t, until in self._release_until_s.items() if until > sim_time_s and t not in protected]
        self._release_until_s = {t: u for t, u in self._release_until_s.items() if u > sim_time_s}
        return protected + sorted(held)

    # ------------------------------------------------------------------ #
    def decide(
        self,
        sim_time_s: float,
        city: CityState,
        recommendations: Sequence[AgentRecommendation],
        events: Sequence[OrchestratorEvent] = (),
    ) -> Optional[OrchestratorDecision]:
        """Combine all agent recommendations into one decision (or ``None`` if there is nothing to decide)."""
        emergency_actions: List[SignalAction] = []
        traffic_actions: List[SignalAction] = []
        parking: List[ParkingRecommendation] = []
        for rec in recommendations:
            for act in rec.signal_actions:
                (emergency_actions if act.priority.rank == 1 else traffic_actions).append(act)
            parking.extend(rec.parking)
        if not (emergency_actions or traffic_actions or parking):
            return None

        decision = OrchestratorDecision(
            sim_time_s=sim_time_s, emergency_active=city.emergency_active,
            source_event_ids=[e.event_id for e in events])
        locked = self.locked_junctions(city, sim_time_s)
        decision.reasons.append(
            f"emergency active on {', '.join(e.vehicle_id for e in city.active_emergencies)}; "
            f"junctions locked for ordinary traffic: {', '.join(locked) or 'none'}"
            if city.emergency_active else
            ("no emergency active; " + ("junctions in post-release hold: " + ", ".join(locked)
                                        if locked else "ordinary optimisation allowed everywhere")))

        # ----- P1: emergency -------------------------------------------------
        kept_emergency = self._select_emergency(emergency_actions, decision)
        # ----- P2: traffic ---------------------------------------------------
        kept_traffic = self._select_traffic(traffic_actions, locked, kept_emergency, sim_time_s, decision)
        decision.signal_actions = kept_emergency + kept_traffic + [
            a for a in traffic_actions if a.status in (DecisionStatus.SUPERSEDED, DecisionStatus.DEFERRED)
        ] + [a for a in emergency_actions if a.status == DecisionStatus.SUPERSEDED]
        # ----- P3: parking ---------------------------------------------------
        decision.parking_recommendations = self._select_parking(parking, city, decision)

        if kept_emergency:
            decision.governing_rule = "P1_EMERGENCY"
        elif kept_traffic:
            decision.governing_rule = "P2_TRAFFIC"
        elif decision.parking_recommendations:
            decision.governing_rule = "P3_PARKING"
        else:
            decision.governing_rule = "NO_ACTION"
        if not (decision.signal_actions or decision.parking_recommendations or decision.conflicts):
            return None
        return decision

    # ------------------------------------------------------------------ #
    def _select_emergency(self, actions: Sequence[SignalAction], decision: OrchestratorDecision) -> List[SignalAction]:
        """One emergency action per junction; the earliest ETA (then the first received) wins."""
        by_tls: Dict[str, List[SignalAction]] = {}
        for a in actions:
            by_tls.setdefault(a.tls_id, []).append(a)
        kept: List[SignalAction] = []
        for tls in sorted(by_tls):
            ranked = sorted(by_tls[tls], key=lambda a: (a.eta_s if a.eta_s is not None else 1e9, a.created_sim_time_s))
            winner = ranked[0]
            winner.status = DecisionStatus.PROPOSED
            kept.append(winner)
            decision.reasons.append(
                f"P1 emergency: {winner.kind.value} on {tls} for {winner.vehicle_id or 'emergency vehicle'}"
                f"{f' (ETA {winner.eta_s:.0f}s)' if winner.eta_s is not None else ''}")
            for loser in ranked[1:]:
                loser.status = DecisionStatus.SUPERSEDED
                decision.conflicts.append(ConflictRecord(
                    conflict_type="SAME_JUNCTION", rule="P1_EARLIEST_ETA_WINS", winner=winner.action_id,
                    loser=loser.action_id, entity=tls,
                    explanation=f"two emergency actions for {tls}; the one with the earlier ETA is kept"))
        return kept

    def _select_traffic(self, actions: Sequence[SignalAction], locked: Sequence[str],
                        emergency: Sequence[SignalAction], sim_time_s: float,
                        decision: OrchestratorDecision) -> List[SignalAction]:
        cfg = self.config
        emergency_tls = {a.tls_id for a in emergency}
        kept: List[SignalAction] = []
        per_tls: Dict[str, SignalAction] = {}
        for a in sorted(actions, key=lambda x: (x.tls_id, x.kind.value)):
            # P1 over P2
            if a.tls_id in locked or a.tls_id in emergency_tls:
                a.status = DecisionStatus.SUPERSEDED
                a.reason = f"{a.reason} | superseded: junction {a.tls_id} is under emergency priority".strip(" |")
                decision.conflicts.append(ConflictRecord(
                    conflict_type="EMERGENCY_VS_TRAFFIC", rule="P1_EMERGENCY_OVER_P2_TRAFFIC",
                    winner=AgentName.GREEN_CORRIDOR.value, loser=a.action_id, entity=a.tls_id,
                    explanation=f"TrafficMind {a.kind.value} for {a.tls_id} dropped: emergency priority holds the junction"))
                continue
            # worth acting on at all? (avoid needless switching)
            if a.urgency is not None and a.urgency not in cfg.act_on_priorities:
                a.status = DecisionStatus.DEFERRED
                a.reason = f"{a.reason} | not acted on: urgency {a.urgency}".strip(" |")
                continue
            if a.kind == ActionKind.APPLY_GREEN_PLAN:
                moved = self._plan_move(a)
                if moved is not None and moved < cfg.min_plan_change_s:
                    a.status = DecisionStatus.DEFERRED
                    a.reason = f"{a.reason} | not acted on: only {moved:g}s of green would move".strip(" |")
                    continue
                last = self._last_change_s.get(a.tls_id)
                if last is not None and sim_time_s - last < cfg.junction_cooldown_s:
                    a.status = DecisionStatus.DEFERRED
                    a.reason = (f"{a.reason} | cooldown: last change {sim_time_s - last:.0f}s ago "
                                f"(< {cfg.junction_cooldown_s:g}s)").strip(" |")
                    continue
            # one ordinary action per junction per round: a plan beats an immediate tweak
            clash = per_tls.get(a.tls_id)
            if clash is not None:
                loser, winner = (a, clash) if self._rank(clash) <= self._rank(a) else (clash, a)
                loser.status = DecisionStatus.SUPERSEDED
                decision.conflicts.append(ConflictRecord(
                    conflict_type="SAME_JUNCTION", rule="P2_PLAN_OVER_IMMEDIATE", winner=winner.action_id,
                    loser=loser.action_id, entity=a.tls_id,
                    explanation=f"two TrafficMind actions for {a.tls_id} in one round; keeping {winner.kind.value}"))
                if loser is clash:
                    kept = [k for k in kept if k is not clash]
                    per_tls[a.tls_id] = a
                    kept.append(a)
                continue
            per_tls[a.tls_id] = a
            kept.append(a)
            decision.reasons.append(f"P2 traffic: {a.kind.value} on {a.tls_id} ({a.urgency or 'n/a'} urgency)")
        return kept

    @staticmethod
    def _rank(a: SignalAction) -> int:
        return 0 if a.kind == ActionKind.APPLY_GREEN_PLAN else 1

    @staticmethod
    def _plan_move(a: SignalAction) -> Optional[float]:
        """Total green moved is carried in the reason text by the converter; recompute is not possible
        without the current plan, so the converter's figure is parsed when present."""
        marker = "total green moved: "
        if marker in a.reason:
            try:
                return float(a.reason.rsplit(marker, 1)[1].split(" s")[0])
            except ValueError:
                return None
        return None

    def _select_parking(self, recs: Sequence[ParkingRecommendation], city: CityState,
                        decision: OrchestratorDecision) -> List[ParkingRecommendation]:
        if not recs:
            return []
        cfg = self.config
        ranked = sorted(recs, key=lambda r: r.rank)
        emergency_edges = set()
        for e in city.active_emergencies:
            emergency_edges.update(e.route_edges)
        traffic = city.traffic
        junction_level = {j.junction_id: j.level for j in traffic.junctions} if traffic else {}
        edge_junction = traffic.edge_junction if traffic else {}

        def blocked_by_emergency(r: ParkingRecommendation) -> bool:
            return bool(r.edge_id and r.edge_id in emergency_edges)

        def into_congestion(r: ParkingRecommendation) -> bool:
            return bool(r.edge_id and junction_level.get(edge_junction.get(r.edge_id, "")) == "HIGH")

        usable: List[ParkingRecommendation] = []
        for r in ranked:
            if blocked_by_emergency(r):
                r.status = DecisionStatus.DEFERRED
                r.decision_reason = "zone is on the emergency vehicle's route; not recommended while it is active"
                decision.conflicts.append(ConflictRecord(
                    conflict_type="PARKING_VS_EMERGENCY", rule="P1_EMERGENCY_OVER_P3_PARKING",
                    winner=AgentName.GREEN_CORRIDOR.value, loser=r.zone_id, entity=r.zone_id,
                    explanation=f"{r.name} ({r.zone_id}) is on road {r.edge_id}, part of the active emergency route"))
                continue
            usable.append(r)
        # prefer a zone that does not feed a HIGH-congested junction, if one exists
        calm = [r for r in usable if not into_congestion(r)]
        if calm and usable and into_congestion(usable[0]):
            first = usable[0]
            first.status = DecisionStatus.DEFERRED
            first.decision_reason = "feeds a junction that is already HIGH congested; a calmer zone is recommended"
            decision.conflicts.append(ConflictRecord(
                conflict_type="TRAFFIC_VS_PARKING", rule="P2_TRAFFIC_OVER_P3_PARKING",
                winner="traffic_mind", loser=first.zone_id, entity=first.zone_id,
                explanation=f"{first.zone_id} is reached through a HIGH congested junction; recommending {calm[0].zone_id}"))
            usable = calm + [r for r in usable if r not in calm and r is not first]
        out: List[ParkingRecommendation] = []
        for i, r in enumerate(usable, start=1):
            r.status = DecisionStatus.ADVISORY
            r.decision_reason = r.decision_reason or ("top recommendation" if i == 1 else "alternative")
            out.append(r)
        if out:
            decision.reasons.append(
                f"P3 parking: recommend {out[0].name} ({out[0].zone_id})"
                + (f" instead of {out[0].alternative_to}" if out[0].is_alternative else ""))
        return out + [r for r in ranked if r.status == DecisionStatus.DEFERRED]
