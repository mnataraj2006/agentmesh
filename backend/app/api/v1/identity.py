"""Cryptographic identity challenge-response and signed message API endpoints."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.identity.schemas import (
    ChallengeCreateRequest,
    ChallengeResponse,
    ChallengeVerifyRequest,
    ChallengeVerifyResponse,
    MessageVerifyResponse,
    SignedMessageEnvelope,
)
from app.modules.identity.service import (
    issue_challenge,
    verify_challenge,
    verify_signed_message,
)

router = APIRouter(prefix="/identity", tags=["identity"])


@router.post("/challenges", response_model=ChallengeResponse, status_code=status.HTTP_201_CREATED)
def create_challenge(
    req: ChallengeCreateRequest,
    db: Session = Depends(get_db),
) -> ChallengeResponse:
    return issue_challenge(db, req.agent_id)


@router.post("/verify", response_model=ChallengeVerifyResponse)
def post_verify_challenge(
    req: ChallengeVerifyRequest,
    db: Session = Depends(get_db),
) -> ChallengeVerifyResponse:
    return verify_challenge(db, req)


@router.post("/messages/verify", response_model=MessageVerifyResponse)
def post_verify_message(
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> MessageVerifyResponse:
    return verify_signed_message(db, envelope)
