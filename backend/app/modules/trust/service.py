"""Beta-Bayesian trust engine using Beta(2, 2) prior and SciPy credible intervals.

Cold-start policy:
- Every new agent starts at Beta(alpha=2.0, beta=2.0): posterior mean = 0.500,
  90% credible interval ≈ [0.1466, 0.8534], confidence = 1 - width ≈ 0.2932.
- Only independently verified task outcomes update alpha/beta:
  - verified_success       -> alpha += 1.0
  - attributable_failure   -> beta  += 1.0
  - infra_failure          -> alpha/beta unchanged (recorded for observability only)
- Arbitrary or peer feedback reviews NEVER directly alter trust state.
"""

import json
import uuid
from datetime import datetime, timezone

from scipy.stats import beta as beta_dist
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, ForbiddenError, NotFoundError
from app.modules.audit.service import record_audit_event
from app.modules.registry.models import AgentProfile
from app.modules.trust.models import (
    AgentTrustState,
    FeedbackReview,
    TaskOutcomeReceipt,
    TrustEvidenceEvent,
)
from app.modules.trust.schemas import (
    AgentTrustResponse,
    FeedbackReviewResponse,
    FeedbackSubmissionPayload,
    TaskOutcomeReceiptResponse,
    TrustEvidenceEventResponse,
)

PRIOR_ALPHA = 2.0
PRIOR_BETA = 2.0
CREDIBLE_LEVEL_LOW = 0.05
CREDIBLE_LEVEL_HIGH = 0.95
PRIOR_POLICY_NOTE = (
    "Beta(2, 2) weakly informative symmetric prior. Cold-start agents begin at "
    "posterior mean 0.500 with wide 90% credible interval [0.13535, 0.86465]. "
    "Only independently verified task outcomes update alpha/beta."
)


def compute_beta_stats(alpha: float, beta: float) -> dict[str, float]:
    """Compute posterior mean, 90% equal-tailed credible interval, and confidence via SciPy."""
    mean = float(alpha / (alpha + beta))
    ci_low = float(beta_dist.ppf(CREDIBLE_LEVEL_LOW, alpha, beta))
    ci_high = float(beta_dist.ppf(CREDIBLE_LEVEL_HIGH, alpha, beta))
    width = max(0.0, min(1.0, ci_high - ci_low))
    confidence = max(0.0, min(1.0, 1.0 - width))
    return {
        "posterior_mean": round(mean, 6),
        "ci_low": round(ci_low, 6),
        "ci_high": round(ci_high, 6),
        "confidence": round(confidence, 6),
    }


def get_or_create_trust_state(db: Session, agent_id: str) -> AgentTrustState:
    state = db.get(AgentTrustState, agent_id)
    if state is not None:
        return state
    stats = compute_beta_stats(PRIOR_ALPHA, PRIOR_BETA)
    state = AgentTrustState(
        agent_id=agent_id,
        alpha=PRIOR_ALPHA,
        beta=PRIOR_BETA,
        verified_successes=0,
        attributable_failures=0,
        infra_failures=0,
        posterior_mean=stats["posterior_mean"],
        ci_low=stats["ci_low"],
        ci_high=stats["ci_high"],
        confidence=stats["confidence"],
    )
    db.add(state)
    db.flush()
    return state


def get_agent_trust_response(db: Session, agent_id: str) -> AgentTrustResponse:
    agent = db.get(AgentProfile, agent_id)
    if agent is None:
        raise NotFoundError(f"Agent '{agent_id}' not found")
    state = db.get(AgentTrustState, agent_id)
    if state is None:
        stats = compute_beta_stats(PRIOR_ALPHA, PRIOR_BETA)
        return AgentTrustResponse(
            agent_id=agent_id,
            alpha=PRIOR_ALPHA,
            beta=PRIOR_BETA,
            verified_successes=0,
            attributable_failures=0,
            infra_failures=0,
            posterior_mean=stats["posterior_mean"],
            ci_low=stats["ci_low"],
            ci_high=stats["ci_high"],
            confidence=stats["confidence"],
            is_cold_start=True,
            trust_source="beta_prior_cold_start",
            prior_policy=PRIOR_POLICY_NOTE,
            updated_at=None,
        )

    is_cold = (state.verified_successes + state.attributable_failures) == 0
    return AgentTrustResponse(
        agent_id=state.agent_id,
        alpha=state.alpha,
        beta=state.beta,
        verified_successes=state.verified_successes,
        attributable_failures=state.attributable_failures,
        infra_failures=state.infra_failures,
        posterior_mean=state.posterior_mean,
        ci_low=state.ci_low,
        ci_high=state.ci_high,
        confidence=state.confidence,
        is_cold_start=is_cold,
        trust_source="beta_prior_cold_start" if is_cold else "beta_bayesian_persisted",
        prior_policy=PRIOR_POLICY_NOTE,
        updated_at=state.updated_at,
    )


def apply_receipt_to_trust(
    db: Session,
    receipt: TaskOutcomeReceipt,
    *,
    reason: str,
) -> TrustEvidenceEvent | None:
    """Apply a TaskOutcomeReceipt to AgentTrustState idempotently within the caller's transaction.

    Returns None if this receipt_id has already been applied.
    """
    existing = db.scalar(
        select(TrustEvidenceEvent).where(TrustEvidenceEvent.receipt_id == receipt.id)
    )
    if existing is not None:
        return None

    state = get_or_create_trust_state(db, receipt.agent_id)
    alpha_before = state.alpha
    beta_before = state.beta

    if receipt.verification_status == "verified_success":
        state.alpha += 1.0
        state.verified_successes += 1
    elif receipt.verification_status == "attributable_failure":
        state.beta += 1.0
        state.attributable_failures += 1
    elif receipt.verification_status == "infra_failure":
        # Infrastructure failures (timeout, cancellation, system error) do NOT penalize alpha/beta.
        state.infra_failures += 1
    else:
        raise ValueError(f"Unsupported verification_status: {receipt.verification_status}")

    stats = compute_beta_stats(state.alpha, state.beta)
    state.posterior_mean = stats["posterior_mean"]
    state.ci_low = stats["ci_low"]
    state.ci_high = stats["ci_high"]
    state.confidence = stats["confidence"]
    state.updated_at = datetime.now(timezone.utc)

    evidence = TrustEvidenceEvent(
        id=f"tev_{uuid.uuid4().hex}",
        agent_id=receipt.agent_id,
        receipt_id=receipt.id,
        workflow_id=receipt.workflow_id,
        task_id=receipt.task_id,
        attempt=receipt.attempt,
        outcome=receipt.verification_status,
        alpha_before=alpha_before,
        beta_before=beta_before,
        alpha_after=state.alpha,
        beta_after=state.beta,
        posterior_mean_after=state.posterior_mean,
        reason=reason,
    )
    db.add(evidence)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return None

    record_audit_event(
        db,
        actor_id="trust_engine",
        event_type=f"trust.{receipt.verification_status}",
        target_id=receipt.agent_id,
        reason=reason,
        metadata={
            "receipt_id": receipt.id,
            "workflow_id": receipt.workflow_id,
            "task_id": receipt.task_id,
            "attempt": receipt.attempt,
            "alpha_before": alpha_before,
            "beta_before": beta_before,
            "alpha_after": state.alpha,
            "beta_after": state.beta,
            "posterior_mean_after": state.posterior_mean,
            "ci_low": state.ci_low,
            "ci_high": state.ci_high,
            "confidence": state.confidence,
        },
        commit=False,
    )
    return evidence


def submit_receipt_gated_feedback(
    db: Session,
    *,
    reviewer_agent_id: str,
    payload: FeedbackSubmissionPayload,
) -> FeedbackReviewResponse:
    """Persist peer feedback gated by an outcome receipt WITHOUT modifying trust state."""
    reviewer = db.get(AgentProfile, reviewer_agent_id)
    if reviewer is None:
        raise NotFoundError(f"Reviewer agent '{reviewer_agent_id}' not found")

    receipt = db.get(TaskOutcomeReceipt, payload.receipt_id)
    if receipt is None:
        record_audit_event(
            db,
            actor_id=reviewer_agent_id,
            event_type="feedback.invalid_receipt_rejected",
            target_id=payload.receipt_id,
            reason="Feedback rejected because referenced TaskOutcomeReceipt does not exist",
        )
        raise NotFoundError(f"Outcome receipt '{payload.receipt_id}' not found")

    subject = db.get(AgentProfile, receipt.agent_id)
    if subject is None:
        raise NotFoundError(f"Subject agent '{receipt.agent_id}' not found")

    # 1. Block self-review
    if reviewer.id == subject.id:
        record_audit_event(
            db,
            actor_id=reviewer_agent_id,
            event_type="feedback.self_review_rejected",
            target_id=receipt.id,
            reason="Agent attempted to review its own task outcome receipt",
        )
        raise ForbiddenError("Self-review is not allowed")

    # 2. Block same-owner review (anti-Sybil)
    if reviewer.owner_id and subject.owner_id and reviewer.owner_id == subject.owner_id:
        record_audit_event(
            db,
            actor_id=reviewer_agent_id,
            event_type="feedback.same_owner_review_rejected",
            target_id=receipt.id,
            reason="Rejected review between two agents controlled by the same owner",
            metadata={"owner_id": reviewer.owner_id, "subject_agent_id": subject.id},
        )
        raise ForbiddenError("Same-owner peer reviews are not allowed")

    # 3. Block duplicate review for same (receipt_id, reviewer_agent_id)
    review = FeedbackReview(
        id=f"fbk_{uuid.uuid4().hex[:16]}",
        receipt_id=receipt.id,
        reviewer_agent_id=reviewer.id,
        reviewer_owner_id=reviewer.owner_id or "",
        subject_agent_id=subject.id,
        subject_owner_id=subject.owner_id or "",
        rating=payload.rating,
        comment=payload.comment,
    )
    db.add(review)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        record_audit_event(
            db,
            actor_id=reviewer_agent_id,
            event_type="feedback.duplicate_review_rejected",
            target_id=receipt.id,
            reason="Duplicate feedback review for same receipt and reviewer rejected",
        )
        raise ConflictError("Duplicate feedback review for this receipt") from exc

    record_audit_event(
        db,
        actor_id=reviewer_agent_id,
        event_type="feedback.recorded_no_trust_effect",
        target_id=subject.id,
        reason="Receipt-gated cross-owner feedback recorded (does NOT directly alter trust)",
        metadata={"receipt_id": receipt.id, "rating": payload.rating},
        commit=False,
    )
    db.commit()
    db.refresh(review)

    return FeedbackReviewResponse(
        id=review.id,
        receipt_id=review.receipt_id,
        reviewer_agent_id=review.reviewer_agent_id,
        reviewer_owner_id=review.reviewer_owner_id,
        subject_agent_id=review.subject_agent_id,
        subject_owner_id=review.subject_owner_id,
        rating=review.rating,
        comment=review.comment,
        affects_trust_directly=False,
        created_at=review.created_at,
    )


def list_trust_history(db: Session, agent_id: str, limit: int = 100) -> list[TrustEvidenceEventResponse]:
    events = list(
        db.scalars(
            select(TrustEvidenceEvent)
            .where(TrustEvidenceEvent.agent_id == agent_id)
            .order_by(TrustEvidenceEvent.created_at.asc())
            .limit(min(max(limit, 1), 500))
        ).all()
    )
    return [
        TrustEvidenceEventResponse(
            id=e.id,
            agent_id=e.agent_id,
            receipt_id=e.receipt_id,
            workflow_id=e.workflow_id,
            task_id=e.task_id,
            attempt=e.attempt,
            outcome=e.outcome,
            alpha_before=e.alpha_before,
            beta_before=e.beta_before,
            alpha_after=e.alpha_after,
            beta_after=e.beta_after,
            posterior_mean_after=e.posterior_mean_after,
            reason=e.reason,
            created_at=e.created_at,
        )
        for e in events
    ]


def list_agent_receipts(db: Session, agent_id: str, limit: int = 100) -> list[TaskOutcomeReceiptResponse]:
    receipts = list(
        db.scalars(
            select(TaskOutcomeReceipt)
            .where(TaskOutcomeReceipt.agent_id == agent_id)
            .order_by(TaskOutcomeReceipt.issued_at.desc())
            .limit(min(max(limit, 1), 500))
        ).all()
    )
    return [
        TaskOutcomeReceiptResponse(
            id=r.id,
            workflow_id=r.workflow_id,
            task_id=r.task_id,
            attempt=r.attempt,
            agent_id=r.agent_id,
            result_id=r.result_id,
            result_hash=r.result_hash,
            verification_status=r.verification_status,
            verdict_summary=r.verdict_summary,
            checks=json.loads(r.checks_json or "{}"),
            issued_at=r.issued_at,
        )
        for r in receipts
    ]


def list_agent_feedback(db: Session, agent_id: str, limit: int = 100) -> list[FeedbackReviewResponse]:
    reviews = list(
        db.scalars(
            select(FeedbackReview)
            .where(FeedbackReview.subject_agent_id == agent_id)
            .order_by(FeedbackReview.created_at.desc())
            .limit(min(max(limit, 1), 500))
        ).all()
    )
    return [
        FeedbackReviewResponse(
            id=r.id,
            receipt_id=r.receipt_id,
            reviewer_agent_id=r.reviewer_agent_id,
            reviewer_owner_id=r.reviewer_owner_id,
            subject_agent_id=r.subject_agent_id,
            subject_owner_id=r.subject_owner_id,
            rating=r.rating,
            comment=r.comment,
            affects_trust_directly=False,
            created_at=r.created_at,
        )
        for r in reviews
    ]
