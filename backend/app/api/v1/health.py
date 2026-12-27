"""Health and readiness endpoints for AgentMesh."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import check_database_connection, get_db
from app.core.errors import AppError
from app.modules import FOUNDATION_MODULES

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str
    phase: str
    timestamp: str
    modules: list[str]


class ReadinessResponse(BaseModel):
    status: str
    database: str
    timestamp: str


@router.get("/health", response_model=HealthResponse, status_code=status.HTTP_200_OK)
def health_check(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Liveness check returning service metadata and registered foundation modules."""
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.app_env,
        phase="phase-1-foundation",
        timestamp=datetime.now(timezone.utc).isoformat(),
        modules=list(FOUNDATION_MODULES),
    )


@router.get("/health/ready", response_model=ReadinessResponse, status_code=status.HTTP_200_OK)
def readiness_check(db: Session = Depends(get_db)) -> ReadinessResponse:
    """Readiness check verifying active database connectivity."""
    try:
        check_database_connection(db)
    except Exception as exc:
        raise AppError(
            "Database connectivity check failed",
            code="database_unavailable",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        ) from exc

    return ReadinessResponse(
        status="ready",
        database="connected",
        timestamp=datetime.now(timezone.utc).isoformat(),
    )
