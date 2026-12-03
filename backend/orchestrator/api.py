"""FastAPI router for the orchestrator (thin layer over OrchestratorService).

Usage (from the repository root):
    pip install fastapi uvicorn
    uvicorn backend.orchestrator.api:app --reload
Then open http://127.0.0.1:8000/docs
Allowed browser origins: set TRAFFORA_CORS_ORIGINS="http://localhost:5173,https://your-frontend" (never "*").
Mount into an existing app instead with:  app.include_router(create_router(service), prefix="/orchestrator")
"""
from __future__ import annotations

import os
from typing import Optional

from .service import OrchestratorService


def create_router(service: Optional[OrchestratorService] = None):
    from fastapi import APIRouter            # imported lazily: fastapi is optional

    svc = service or OrchestratorService()
    router = APIRouter()

    from fastapi.responses import JSONResponse

    def guard(fn, *a, **kw):
        try:
            return fn(*a, **kw)
        except Exception as exc:                            # {"error": {...}}: 409 = not running, 400 = anything else
            code = getattr(exc, "code", exc.__class__.__name__)
            not_running = "not been started" in str(exc) or "not running" in str(exc).lower()
            return JSONResponse(status_code=409 if not_running else 400,
                                content={"error": {"code": code, "message": str(exc)}})

    @router.get("/health")
    def health():
        return {"status": "ok", "simulation_initialized": svc._orch is not None, "cors_origins": cors_origins()}

    @router.post("/simulation/start")
    def start():
        return guard(svc.start_simulation)

    @router.post("/simulation/stop")
    def stop():
        return guard(svc.stop_simulation)

    @router.post("/simulation/step")
    def step(n: int = 1):
        return guard(svc.step_simulation, n)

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

    @router.get("/events")
    def events(limit: int = 100):
        return guard(svc.get_events, limit)

    @router.get("/emergency")
    def emergency():
        return guard(svc.get_emergency_events)

    @router.get("/analytics/traffic")
    def traffic():
        return guard(svc.get_traffic_analytics)

    @router.get("/analytics/parking")
    def parking(destination_id: Optional[str] = None, origin_junction: Optional[str] = None):
        return guard(svc.get_parking_analytics, destination_id, origin_junction)

    @router.get("/metrics")
    def metrics():
        return guard(svc.get_metrics)

    @router.get("/signals")
    def signals():
        return guard(svc.get_signals)

    @router.get("/network")
    def network():
        return guard(svc.get_network)

    return router


def cors_origins() -> list:
    """Allowed browser origins: TRAFFORA_CORS_ORIGINS (comma separated), default the Vite dev server only."""
    raw = os.environ.get("TRAFFORA_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,https://traffora-ai.vercel.app,https://traffora-d4dxpzvnx-triple-x2.vercel.app")
    return [o.strip() for o in raw.split(",") if o.strip() and o.strip() != "*"]


def create_app(service: Optional[OrchestratorService] = None):
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    app = FastAPI(title="Traffora-AI Central Orchestrator")
    app.add_middleware(CORSMiddleware, allow_origins=cors_origins(), allow_methods=["GET", "POST"],
                       allow_headers=["*"])
    app.include_router(create_router(service))
    return app


try:                                                         # `uvicorn backend.orchestrator.api:app`
    app = create_app()
except ImportError:                                          # fastapi not installed: importing this module is still safe
    app = None