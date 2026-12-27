"""Authenticated trust, reputation history, outcome receipt, and receipt-gated feedback APIs."""

from fastapi import APIRouter, Depends, Query, status
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError, ForbiddenError
from app.modules.identity.schemas import SignedMessageEnvelope
from app.modules.identity.service import verify_signed_message
from app.modules.security.owners import OwnerAccount, get_authenticated_owner
from app.modules.trust.schemas import (
    AgentTrustResponse,
    FeedbackReviewResponse,
    FeedbackSubmissionPayload,
    TaskOutcomeReceiptResponse,
    TrustEvidenceEventResponse,
)
from app.modules.trust.service import (
    get_agent_trust_response,
    list_agent_feedback,
    list_agent_receipts,
    list_trust_history,
    submit_receipt_gated_feedback,
)

router = APIRouter(prefix="/trust", tags=["trust"])


@router.get("/agents/{agent_id}", response_model=AgentTrustResponse)
def get_agent_trust(
    agent_id: str,
    _owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentTrustResponse:
    """Return Beta-Bayesian trust state, posterior mean, 90% CI, and confidence."""
    return get_agent_trust_response(db, agent_id)


@router.get("/agents/{agent_id}/history", response_model=list[TrustEvidenceEventResponse])
def get_agent_trust_history(
    agent_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    _owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> list[TrustEvidenceEventResponse]:
    """Return chronological trust state transitions backed by outcome receipts."""
    return list_trust_history(db, agent_id, limit=limit)


@router.get("/agents/{agent_id}/evidence", response_model=list[TaskOutcomeReceiptResponse])
def get_agent_evidence(
    agent_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    _owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> list[TaskOutcomeReceiptResponse]:
    """Return server-issued task outcome receipts with SHA-256 hashes and verification checks."""
    return list_agent_receipts(db, agent_id, limit=limit)


@router.get("/agents/{agent_id}/feedback", response_model=list[FeedbackReviewResponse])
def get_agent_feedback(
    agent_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    _owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> list[FeedbackReviewResponse]:
    """Return receipt-gated peer feedback (audit visibility only; zero direct trust effect)."""
    return list_agent_feedback(db, agent_id, limit=limit)


@router.post("/feedback", response_model=FeedbackReviewResponse, status_code=status.HTTP_201_CREATED)
def post_receipt_gated_feedback(
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> FeedbackReviewResponse:
    """Submit signed, receipt-gated cross-owner feedback (never directly alters trust)."""
    verified = verify_signed_message(db, envelope)
    if verified.action != "review.submit":
        raise ForbiddenError(f"Signed action '{verified.action}' is not authorized to submit feedback")
    try:
        payload = FeedbackSubmissionPayload.model_validate(envelope.payload)
    except ValidationError as exc:
        raise AppError(
            "Invalid feedback payload",
            code="invalid_feedback_payload",
            details=exc.errors(),
        ) from exc

    return submit_receipt_gated_feedback(
        db,
        reviewer_agent_id=verified.sender_id,
        payload=payload,
    )
