"""Authenticated STAM discovery and optimal team-assignment API endpoints.

Security invariant: Authorization and Ed25519 signed-message verification are
enforced directly at execution time inside these endpoints, not solely at a
standalone verification endpoint.
"""

from fastapi import APIRouter, Depends
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError, ForbiddenError
from app.modules.discovery.schemas import (
    DiscoveryResponse,
    TaskDiscoveryRequest,
    TeamAssignmentResponse,
)
from app.modules.discovery.service import assign_team, discover_candidates
from app.modules.identity.schemas import SignedMessageEnvelope
from app.modules.identity.service import verify_signed_message

router = APIRouter(prefix="/discovery", tags=["discovery"])


def _parse_task_request(envelope: SignedMessageEnvelope) -> TaskDiscoveryRequest:
    try:
        return TaskDiscoveryRequest.model_validate(envelope.payload)
    except ValidationError as exc:
        raise AppError(
            "Signed envelope payload does not match TaskDiscoveryRequest schema",
            code="invalid_discovery_payload",
            details=exc.errors(),
        ) from exc


@router.post("/discover", response_model=DiscoveryResponse)
def post_discover_candidates(
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> DiscoveryResponse:
    """Discover and rank eligible agents for a structured multi-role task."""
    verified = verify_signed_message(db, envelope)
    if verified.action not in {"task.discover", "task.request"}:
        raise ForbiddenError(
            f"Signed action '{verified.action}' is not authorized for discovery"
        )
    task_req = _parse_task_request(envelope)
    return discover_candidates(db, task_req, requester_agent_id=verified.sender_id)


@router.post("/assign", response_model=TeamAssignmentResponse)
def post_assign_team(
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> TeamAssignmentResponse:
    """Compute an optimal distinct-agent team assignment for a structured task."""
    verified = verify_signed_message(db, envelope)
    if verified.action not in {"task.assign", "task.request"}:
        raise ForbiddenError(
            f"Signed action '{verified.action}' is not authorized for team assignment"
        )
    task_req = _parse_task_request(envelope)
    return assign_team(db, task_req, requester_agent_id=verified.sender_id)
