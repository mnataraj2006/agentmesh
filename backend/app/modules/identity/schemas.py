"""Pydantic schemas for identity challenges and canonical signed message envelopes."""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class ChallengeCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_id: str = Field(..., min_length=2, max_length=64)


class ChallengeResponse(BaseModel):
    challenge_id: str
    agent_id: str
    nonce: str
    expires_at: str
    canonical_payload: dict[str, Any]


class ChallengeVerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_id: str = Field(..., min_length=2, max_length=64)
    challenge_id: str = Field(..., min_length=2, max_length=64)
    signature: str = Field(..., min_length=16, max_length=512)


class ChallengeVerifyResponse(BaseModel):
    verified: bool
    agent_id: str
    challenge_id: str
    key_fingerprint: str
    verified_at: str


class SignedMessageEnvelope(BaseModel):
    """Canonical signed message envelope submitted by an agent."""

    model_config = ConfigDict(extra="forbid")

    sender_id: str = Field(..., min_length=2, max_length=64)
    action: str = Field(..., min_length=2, max_length=120)
    task_ref: str | None = Field(default=None, max_length=120)
    payload: dict[str, Any] = Field(default_factory=dict)
    nonce: str = Field(..., min_length=8, max_length=128)
    timestamp: str = Field(..., min_length=10, max_length=64)
    signature: str = Field(..., min_length=16, max_length=512)


class MessageVerifyResponse(BaseModel):
    verified: bool
    sender_id: str
    action: str
    task_ref: str | None
    nonce: str
    key_fingerprint: str
    verified_at: str
