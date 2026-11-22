"""Agent registry: registers the three agents, tracks availability and contains initialisation errors."""

from __future__ import annotations

import logging
from typing import Dict, Iterable, List, Optional

from .adapters import (
    AgentAdapter,
    AgentContext,
    GreenCorridorAdapter,
    ParkSenseAdapter,
    TrafficMindAdapter,
)
from .exceptions import AgentInitializationError, AgentUnavailableError
from .schemas import AgentHealth, AgentName, AgentStatus, ControlMode

logger = logging.getLogger(__name__)


class AgentRegistry:
    def __init__(self) -> None:
        self._adapters: Dict[AgentName, AgentAdapter] = {}

    def register(self, adapter: AgentAdapter, replace: bool = False) -> None:
        if adapter.name in self._adapters and not replace:
            raise ValueError(f"{adapter.name.value} is already registered")
        self._adapters[adapter.name] = adapter

    def unregister(self, name: AgentName) -> None:
        self._adapters.pop(name, None)

    def registered(self) -> List[AgentName]:
        return list(self._adapters)

    def get(self, name: AgentName) -> AgentAdapter:
        """The adapter of an available agent. Raises AgentUnavailableError otherwise."""
        adapter = self._adapters.get(name)
        if adapter is None:
            raise AgentUnavailableError(f"{name.value} is not registered")
        if not adapter.status.available:
            raise AgentUnavailableError(f"{name.value} is not available: {adapter.status.last_error or adapter.status.health.value}")
        return adapter

    def get_optional(self, name: AgentName) -> Optional[AgentAdapter]:
        adapter = self._adapters.get(name)
        return adapter if adapter is not None and adapter.status.available else None

    def adapters(self) -> List[AgentAdapter]:
        return list(self._adapters.values())

    def available(self) -> List[AgentName]:
        return [n for n, a in self._adapters.items() if a.status.available]

    def initialize_all(self, ctx: AgentContext) -> Dict[AgentName, AgentStatus]:
        """Initialise every registered agent. A failing agent is marked UNAVAILABLE; the others still start.
        Each agent can be initialised (and tested) on its own: this only loops over ``adapter.initialize``."""
        results: Dict[AgentName, AgentStatus] = {}
        for name, adapter in self._adapters.items():
            try:
                results[name] = adapter.initialize(ctx)
            except AgentInitializationError as exc:
                logger.error("Initialisation of %s failed: %s", name.value, exc)
                results[name] = adapter.status
        return results

    def statuses(self) -> Dict[AgentName, AgentStatus]:
        return {n: a.status for n, a in self._adapters.items()}

    def shutdown_all(self) -> None:
        for adapter in self._adapters.values():
            adapter.shutdown()


def build_default_registry(mode: ControlMode = ControlMode.FULL) -> AgentRegistry:
    """The three real agents, according to the control mode.

    FIXED_TIME registers nothing (the network's own signal program runs), TRAFFIC_MIND_ONLY registers
    TrafficMind, FULL registers all three."""
    reg = AgentRegistry()
    if mode in (ControlMode.TRAFFIC_MIND_ONLY, ControlMode.FULL):
        reg.register(TrafficMindAdapter())
    if mode == ControlMode.FULL:
        reg.register(GreenCorridorAdapter())
        reg.register(ParkSenseAdapter())
    return reg
