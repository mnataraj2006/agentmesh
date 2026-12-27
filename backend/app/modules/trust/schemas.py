"""Pydantic schemas for Phase 5 trust state, receipts, evidence, and receipt-gated feedback."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class AgentTrustResponse(BaseModel):
    agent_id: str
    alpha: float
    beta: float
    verified_successes: int
    attributable_failures: int
    infra_failures: int
    posterior_mean: float
    ci_low: float
    ci_high: float
    confidence: float
    is_cold_start: bool
    trust_source: str
    prior_policy: str
    updated_at: datetime | None


class TaskOutcomeReceiptResponse(BaseModel):
    id: str
    workflow_id: str
    task_id: str
    attempt: int
    agent_id: str
    result_id: str | None
    result_hash: str
    verification_status: str
    verdict_summary: str
    checks: dict[str, Any]
    issued_at: datetime


class TrustEvidenceEventResponse(BaseModel):
    id: str
    agent_id: str
    receipt_id: str
    workflow_id: str
    task_id: str
    attempt: int
    outcome: str
    alpha_before: float
    beta_before: float
    alpha_after: float
    beta_after: float
    posterior_mean_after: float
    reason: str
    created_at: datetime


class FeedbackSubmissionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    receipt_id: str = Field(..., min_length=4, max_length=64)
    rating: int = Field(..., ge=1, le=5)
    comment: str = Field(default="", max_length=1000)


class FeedbackReviewResponse(BaseModel):
    id: str
    receipt_id: str
    reviewer_agent_id: str
    reviewer_owner_id: str
    subject_agent_id: str
    subject_owner_id: str
    rating: int
    comment: str
    affects_trust_directly: bool
    created_at: datetime
