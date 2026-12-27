"""Authenticated Security Attack Laboratory API endpoints."""

from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError, NotFoundError
from app.modules.security.lab import (
    run_bad_work_attack,
    run_fake_reviews_attack,
    run_impersonation_attack,
    run_to_dict,
)
from app.modules.security.models import AttackRun
from app.modules.security.owners import OwnerAccount, get_authenticated_owner

router = APIRouter(prefix="/security/attacks", tags=["security-attacks"])

ATTACK_RUNNERS = {
    "impersonation": run_impersonation_attack,
    "fake_reviews": run_fake_reviews_attack,
    "bad_work": run_bad_work_attack,
}


@router.post("/{attack_type}/run", status_code=status.HTTP_201_CREATED)
def post_run_attack(
    attack_type: Literal["impersonation", "fake_reviews", "bad_work", "all"],
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> dict:
    """Execute one or all isolated Security Attack Laboratory harnesses against real controls."""
    if attack_type == "all":
        runs = [fn(db, owner) for fn in ATTACK_RUNNERS.values()]
        return {
            "total": len(runs),
            "passed": sum(1 for r in runs if r.passed),
            "runs": [run_to_dict(r) for r in runs],
        }

    runner = ATTACK_RUNNERS.get(attack_type)
    if runner is None:
        raise AppError(f"Unsupported attack type: {attack_type}", code="invalid_attack_type")
    return run_to_dict(runner(db, owner))


@router.get("")
def get_attack_history(
    limit: int = Query(default=50, ge=1, le=200),
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> list[dict]:
    """Return attack execution history for the authenticated owner."""
    runs = list(
        db.query(AttackRun)
        .filter_by(owner_id=owner.id)
        .order_by(AttackRun.created_at.desc())
        .limit(limit)
        .all()
    )
    return [run_to_dict(r) for r in runs]


@router.get("/{run_id}")
def get_attack_run(
    run_id: str,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> dict:
    """Return a single persisted attack run report belonging to the authenticated owner."""
    run = db.get(AttackRun, run_id)
    if run is None or run.owner_id != owner.id:
        raise NotFoundError(f"Attack run '{run_id}' not found")
    return run_to_dict(run)
