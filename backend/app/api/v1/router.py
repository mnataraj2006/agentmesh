"""Aggregated API v1 router."""

from fastapi import APIRouter

from app.api.v1.agents import router as agents_router
from app.api.v1.attacks import router as attacks_router
from app.api.v1.audit import router as audit_router
from app.api.v1.demo import router as demo_router
from app.api.v1.discovery import router as discovery_router
from app.api.v1.health import router as health_router
from app.api.v1.identity import router as identity_router
from app.api.v1.trust import router as trust_router
from app.api.v1.workflows import router as workflows_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(agents_router)
api_router.include_router(identity_router)
api_router.include_router(discovery_router)
api_router.include_router(workflows_router)
api_router.include_router(trust_router)
api_router.include_router(attacks_router)
api_router.include_router(audit_router)
api_router.include_router(demo_router)
