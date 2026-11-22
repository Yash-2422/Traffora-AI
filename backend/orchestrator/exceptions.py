"""Orchestrator exceptions. Every error carries a stable machine-readable ``code``."""

from __future__ import annotations

from typing import Any, Dict


class OrchestratorError(Exception):
    """Base class for all orchestrator errors."""

    code = "ORCHESTRATOR_ERROR"

    def to_dict(self) -> Dict[str, Any]:
        return {"status": "error", "code": self.code, "message": str(self)}


class AgentInitializationError(OrchestratorError):
    """An agent could not be created or bound to the shared simulation."""

    code = "AGENT_INIT_FAILED"


class AgentUnavailableError(OrchestratorError):
    """An agent was requested but is not registered or not available."""

    code = "AGENT_UNAVAILABLE"


class AgentCallError(OrchestratorError):
    """An agent returned an error envelope or raised during a call."""

    code = "AGENT_CALL_FAILED"


class SimulationError(OrchestratorError):
    """Base class for simulation-related failures."""

    code = "SIMULATION_ERROR"


class SimulationConnectionError(SimulationError):
    """SUMO could not be started or the TraCI connection was lost."""

    code = "SIMULATION_CONNECTION"


class SimulationNotRunningError(SimulationError):
    """An operation needs a running simulation."""

    code = "SIMULATION_NOT_RUNNING"


class SimulationEndedError(SimulationError):
    """The simulation reached its end time or SUMO terminated."""

    code = "SIMULATION_ENDED"


class DirectSignalControlBlockedError(OrchestratorError):
    """An agent tried to write to a traffic light outside the validated path."""

    code = "DIRECT_SIGNAL_CONTROL_BLOCKED"


class UnsafeActionError(OrchestratorError):
    """An action was applied without validation, or failed validation."""

    code = "UNSAFE_ACTION"


class InvalidEventError(OrchestratorError):
    """An event failed validation."""

    code = "INVALID_EVENT"


class SchemaConversionError(OrchestratorError):
    """An agent output could not be converted to the orchestrator schemas."""

    code = "SCHEMA_CONVERSION_FAILED"
