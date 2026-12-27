"""FastAPI application entry point for AgentMesh."""

import logging
from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import RequestLoggingMiddleware, configure_logging

# Ensure all ORM models are registered on Base.metadata.
from app.modules.audit import models as _audit_models  # noqa: F401
from app.modules.identity import models as _identity_models  # noqa: F401
from app.modules.orchestration import models as _orchestration_models  # noqa: F401
from app.modules.registry import models as _registry_models  # noqa: F401
from app.modules.security import models as _security_models  # noqa: F401
from app.modules.security import owners as _owner_models  # noqa: F401
from app.modules.trust import models as _trust_models  # noqa: F401

settings = get_settings()
configure_logging(log_level=settings.log_level, log_format=settings.log_format)
logger = logging.getLogger("agentmesh.app")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    logger.info(
        "Starting %s v%s (%s)",
        settings.app_name,
        settings.app_version,
        settings.app_env,
    )
    yield
    logger.info("Shutting down %s", settings.app_name)


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Secure, trust-aware multi-agent collaboration platform (Phase 1 Foundation).",
        debug=settings.debug,
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.add_middleware(RequestLoggingMiddleware)

    register_exception_handlers(application)
    application.include_router(api_router, prefix=settings.api_v1_prefix)

    @application.get("/", tags=["root"])
    def root() -> dict[str, str]:
        return {
            "service": settings.app_name,
            "version": settings.app_version,
            "phase": "phase-1-foundation",
            "docs": "/docs",
            "health": f"{settings.api_v1_prefix}/health",
        }

    return application


app = create_app()
