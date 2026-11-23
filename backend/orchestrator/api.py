"""FastAPI router for the orchestrator (thin layer over OrchestratorService).

Usage (from the repository root):
    pip install fastapi uvicorn
    uvicorn backend.orchestrator.api:app --reload
Then open http://127.0.0.1:8000/docs

Mount into an existing app instead with:  app.include_router(create_router(service), prefix="/orchestrator")
"""
from __future__ import annotations

from typing import Optional

from .service import OrchestratorService


def create_router(service: Optional[OrchestratorService] = None):
    from fastapi import APIRouter, HTTPException            # imported lazily: fastapi is optional

    svc = service or OrchestratorService()
    router = APIRouter(tags=["orchestrator"])

    def guard(fn, *a, **kw):
        try:
            return fn(*a, **kw)
        except Exception as exc:                            # service errors become clean HTTP errors
            code = getattr(exc, "code", exc.__class__.__name__)
            raise HTTPException(status_code=409, detail={"code": code, "message": str(exc)})

    @router.post("/simulation/start")
    def start():
        return guard(svc.start_simulation)

    @router.post("/simulation/stop")
    def stop():
        return guard(svc.stop_simulation)

    @router.get("/status")
    def status():
        return guard(svc.get_status)

    @router.get("/city-state")
    def city_state():
        return guard(svc.get_city_state)

    @router.get("/agents")
    def agents():
        return guard(svc.get_agent_status)

    @router.get("/agents/{name}")
    def agent(name: str):
        return guard(svc.get_agent_status, name)

    @router.get("/decisions/latest")
    def latest_decision():
        return guard(svc.get_latest_decision)

    @router.get("/decisions")
    def decisions(limit: int = 50):
        return guard(svc.get_decisions, limit)

    @router.get("/emergencies")
    def emergencies():
        return guard(svc.get_emergency_events)

    @router.get("/traffic")
    def traffic():
        return guard(svc.get_traffic_analytics)

    @router.get("/parking")
    def parking():
        return guard(svc.get_parking_analytics)

    @router.get("/metrics")
    def metrics():
        return guard(svc.get_metrics)

    return router


def create_app(service: Optional[OrchestratorService] = None):
    from fastapi import FastAPI
    app = FastAPI(title="Traffora-AI Central Orchestrator")
    app.include_router(create_router(service), prefix="/orchestrator")
    return app


try:                                                         # `uvicorn backend.orchestrator.api:app`
    app = create_app()
except ImportError:                                          # fastapi not installed: importing this module is still safe
    app = None