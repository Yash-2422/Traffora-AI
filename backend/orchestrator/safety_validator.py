"""Independent safety validation layer.

The validator does not trust any agent. For every proposed :class:`SignalAction` it re-derives the
facts it needs from the *live simulation* (the signal program SUMO is actually running, the current
phase and the time left in it) and checks the action against configurable, conservative limits.

What is never allowed, whoever asks:

* writing a phase *state string* or jumping to another phase (there is no such action kind);
* changing a yellow or all-red phase, or ending a green that is not followed by a yellow/all-red;
* a green shorter than the minimum or longer than the maximum, or a cycle longer than the maximum;
* an emergency action for a vehicle / junction the orchestrator does not know is an active emergency;
* ordinary traffic optimisation on a junction that is under emergency priority.

Outcomes: ACCEPT, REJECT (unsafe or invalid: never sent to SUMO) or DEFER (valid but not now, for
example a new green plan that must wait for the start of the cycle).
"""

from __future__ import annotations

import logging
import math
from typing import Dict, List, Optional, Protocol, Sequence

from .config import SafetyConfig
from .schemas import (
    ActionKind,
    ActionPurpose,
    CityState,
    SignalAction,
    SignalLiveState,
    SignalProgramInfo,
    ValidationOutcome,
    ValidationSummary,
)

logger = logging.getLogger(__name__)


class SignalInfoProvider(Protocol):
    """What the validator needs from the simulation (implemented by the SimulationCoordinator)."""

    @property
    def is_running(self) -> bool: ...

    @property
    def has_ended(self) -> bool: ...

    @property
    def sim_time_s(self) -> float: ...

    def known_signal_ids(self) -> Sequence[str]: ...

    def program_info(self, tls_id: str) -> SignalProgramInfo: ...

    def live_state(self, tls_id: str) -> SignalLiveState: ...


class _Check:
    """Collects the rules that were checked and what each found."""

    def __init__(self) -> None:
        self.rules: List[str] = []
        self.violations: List[str] = []
        self.deferrals: List[str] = []

    def ok(self, rule: str, condition: bool, message: str) -> bool:
        self.rules.append(rule)
        if not condition:
            self.violations.append(f"{rule}: {message}")
        return condition

    def defer_unless(self, rule: str, condition: bool, message: str) -> bool:
        self.rules.append(rule)
        if not condition:
            self.deferrals.append(f"{rule}: {message}")
        return condition


class SafetyValidator:
    def __init__(self, provider: SignalInfoProvider, config: Optional[SafetyConfig] = None,
                 lookahead_intersections: int = 2) -> None:
        self.provider = provider
        self.config = config or SafetyConfig()
        self.lookahead = lookahead_intersections

    # ------------------------------------------------------------------ #
    def validate(self, action: SignalAction, city: Optional[CityState] = None) -> ValidationSummary:
        """Validate one action against the live simulation. Never raises."""
        chk = _Check()
        try:
            self._run(action, city, chk)
        except Exception as exc:  # a validator that crashes must fail closed
            logger.exception("Safety validation crashed for %s", action.action_id)
            chk.violations.append(f"VALIDATOR_ERROR: {type(exc).__name__}: {exc}")
        if chk.violations:
            outcome, message = ValidationOutcome.REJECT, "; ".join(chk.violations)
        elif chk.deferrals:
            outcome, message = ValidationOutcome.DEFER, "; ".join(chk.deferrals)
        else:
            outcome, message = ValidationOutcome.ACCEPT, "all safety rules passed"
        return ValidationSummary(
            outcome=outcome, rules_checked=chk.rules, violations=chk.violations + chk.deferrals,
            message=message, sim_time_s=self._now())

    def validate_all(self, actions: Sequence[SignalAction], city: Optional[CityState] = None) -> List[ValidationSummary]:
        return [self.validate(a, city) for a in actions]

    # ------------------------------------------------------------------ #
    def _now(self) -> float:
        try:
            return float(self.provider.sim_time_s)
        except Exception:
            return 0.0

    def _run(self, a: SignalAction, city: Optional[CityState], chk: _Check) -> None:
        cfg, prov = self.config, self.provider

        # 1. compatible with the current simulation state
        if not chk.ok("SIMULATION_RUNNING", prov.is_running and not prov.has_ended,
                      "the simulation is not running or has ended"):
            return
        if not chk.ok("KNOWN_JUNCTION", a.tls_id in set(prov.known_signal_ids()),
                      f"{a.tls_id!r} is not a traffic light of the running network"):
            return
        program = prov.program_info(a.tls_id)
        live = prov.live_state(a.tls_id)
        if not chk.ok("PHASE_VALID", 0 <= live.phase_index < len(program.phases),
                      f"live phase {live.phase_index} is not in the program ({len(program.phases)} phases)"):
            return
        current = program.phases[live.phase_index]
        chk.ok("ACTION_FRESH", a.expected_phase_index is None or a.expected_phase_index == live.phase_index,
               f"proposed for phase {a.expected_phase_index} but the signal is now in phase {live.phase_index}")

        # 2. emergency coordination (defence in depth: independent of the decision engine)
        emergency = a.purpose == ActionPurpose.EMERGENCY_PRIORITY
        if emergency:
            self._check_emergency(a, city, chk)
        elif a.purpose == ActionPurpose.TRAFFIC_OPTIMIZATION and city is not None:
            protected = set(city.protected_junctions(self.lookahead)) | set(city.locked_junctions)
            chk.ok("EMERGENCY_LOCK_RESPECTED", a.tls_id not in protected,
                   f"junction {a.tls_id} is under emergency priority; ordinary optimisation is not allowed")

        # 3. the action itself
        if a.kind == ActionKind.APPLY_GREEN_PLAN:
            self._check_plan(a, program, live, chk)
        else:
            self._check_duration_action(a, program, live, current.kind, current.duration_s, emergency, chk)

    # ------------------------------------------------------------------ #
    def _check_emergency(self, a: SignalAction, city: Optional[CityState], chk: _Check) -> None:
        cfg = self.config
        if not chk.ok("EMERGENCY_CONTEXT", city is not None and a.vehicle_id is not None,
                      "an emergency action needs a vehicle id and the city state"):
            return
        match = next((e for e in city.active_emergencies if e.vehicle_id == a.vehicle_id), None)
        if not chk.ok("EMERGENCY_VEHICLE_ACTIVE", match is not None,
                      f"{a.vehicle_id!r} is not an active emergency vehicle"):
            return
        relevant = set(match.upcoming_tls) | set(match.active_priority_tls)
        if match.current_tls:
            relevant.add(match.current_tls)
        chk.ok("EMERGENCY_ON_ROUTE", a.tls_id in relevant,
               f"{a.tls_id} is not a current or upcoming junction of {a.vehicle_id}")
        if a.eta_s is not None:
            chk.ok("EMERGENCY_ETA", 0 <= a.eta_s <= cfg.max_emergency_eta_s,
                   f"ETA {a.eta_s:.0f}s is outside 0..{cfg.max_emergency_eta_s:.0f}s")
        dist = match.upcoming_distance_m.get(a.tls_id)
        if dist is not None:
            chk.ok("EMERGENCY_HORIZON", dist <= cfg.emergency_horizon_m,
                   f"{dist:.0f} m ahead is beyond the {cfg.emergency_horizon_m:.0f} m horizon")

    def _check_duration_action(self, a: SignalAction, program: SignalProgramInfo, live: SignalLiveState,
                               kind: str, programmed_s: float, emergency: bool, chk: _Check) -> None:
        cfg = self.config
        new = a.duration_s
        if not chk.ok("DURATION_SANE", new is not None and math.isfinite(new) and new >= cfg.min_phase_duration_s,
                      f"duration {new!r} is not a finite value of at least {cfg.min_phase_duration_s:g} s"):
            return
        # yellow and all-red are never altered; a change is only possible while a green is running
        if not chk.ok("CLEARANCE_PROTECTED", kind == "green",
                      f"phase {live.phase_index} is {kind}: yellow and all-red phases are never altered"):
            return
        elapsed = live.elapsed_s if live.elapsed_s is not None else max(0.0, programmed_s - live.remaining_s)
        served = elapsed + new
        min_green = cfg.emergency_min_green_s if emergency else cfg.min_green_s
        max_green = cfg.emergency_max_green_s if emergency else cfg.max_green_s
        if a.kind == ActionKind.EXTEND_GREEN:
            chk.ok("KIND_MATCHES_DURATION", new > live.remaining_s - 1e-9,
                   f"EXTEND_GREEN to {new:g}s but {live.remaining_s:g}s remain")
            chk.ok("MAX_EXTENSION", new - live.remaining_s <= cfg.max_extension_s + 1e-9,
                   f"extension of {new - live.remaining_s:g}s exceeds {cfg.max_extension_s:g}s")
            chk.ok("MAX_GREEN", served <= max_green + 1e-9,
                   f"green would run {served:g}s, above the {max_green:g}s maximum")
        elif a.kind in (ActionKind.TRUNCATE_GREEN, ActionKind.END_GREEN_EARLY):
            chk.ok("KIND_MATCHES_DURATION", new <= live.remaining_s + 1e-9,
                   f"{a.kind.value} to {new:g}s but only {live.remaining_s:g}s remain")
            chk.ok("MIN_GREEN", served >= min_green - 1e-9,
                   f"green would end after {served:g}s, below the {min_green:g}s minimum")
            nxt = program.phases[(live.phase_index + 1) % len(program.phases)]
            chk.ok("CLEARANCE_FOLLOWS", nxt.kind in ("yellow", "all_red"),
                   f"phase {nxt.index} after the green is {nxt.kind}: the green must be followed by yellow/all-red")
        elif a.kind == ActionKind.RESTORE_PHASE:
            chk.ok("RESTORE_NOT_ABOVE_PROGRAM", new <= programmed_s + 1e-9,
                   f"restore to {new:g}s exceeds the programmed {programmed_s:g}s")
            # a restore that does not lengthen the running green only shortens a held phase: always safe w.r.t. the cap
            chk.ok("MAX_GREEN", new <= live.remaining_s + 1e-9 or served <= max_green + 1e-9,
                   f"restoring would let the green run {served:g}s, above the {max_green:g}s maximum")

    def _check_plan(self, a: SignalAction, program: SignalProgramInfo, live: SignalLiveState, chk: _Check) -> None:
        cfg = self.config
        greens = program.green_phase_indices
        plan = a.green_plan
        chk.ok("PLAN_PHASES_VALID", set(plan) <= set(greens),
               f"plan names phases {sorted(set(plan) - set(greens))} that are not green phases of the program")
        chk.ok("EVERY_STAGE_SERVED", set(plan) >= set(greens),
               f"green phases {sorted(set(greens) - set(plan))} get no green: every stage must be served")
        finite = all(math.isfinite(v) for v in plan.values())
        if not chk.ok("PLAN_FINITE", finite, "plan contains a non-finite duration"):
            return
        by_index = {p.index: p for p in program.phases}
        new_cycle = 0.0
        for p in program.phases:
            g = plan.get(p.index, p.duration_s)
            new_cycle += g
            if p.index in plan:
                chk.ok("MIN_GREEN", g >= cfg.min_green_s - 1e-9, f"phase {p.index}: green {g:g}s is below {cfg.min_green_s:g}s")
                chk.ok("MAX_GREEN", g <= cfg.max_green_s + 1e-9, f"phase {p.index}: green {g:g}s is above {cfg.max_green_s:g}s")
                change = abs(g - by_index[p.index].duration_s) if p.index in by_index else 0.0
                chk.ok("MAX_CHANGE_PER_STEP", change <= cfg.max_green_change_s + 1e-9,
                       f"phase {p.index}: green changes by {change:g}s, above {cfg.max_green_change_s:g}s")
        chk.ok("MAX_CYCLE", new_cycle <= cfg.max_cycle_s + 1e-9, f"cycle {new_cycle:g}s exceeds {cfg.max_cycle_s:g}s")
        # yellow / all-red / phase order are untouched by construction: only green durations are carried.
        chk.rules.extend(["YELLOW_NOT_SHORTENED", "ALL_RED_NOT_SHORTENED", "PHASE_ORDER_UNCHANGED"])
        first_green = greens[0] if greens else None
        elapsed = (live.elapsed_s if live.elapsed_s is not None
                   else max(0.0, by_index[live.phase_index].duration_s - live.remaining_s))
        chk.defer_unless("PLAN_AT_CYCLE_START",
                         live.phase_index == first_green and elapsed <= cfg.cycle_start_tolerance_s,
                         f"a new green plan is installed only at the start of the cycle "
                         f"(phase {first_green}); signal is in phase {live.phase_index} after {elapsed:g}s")
