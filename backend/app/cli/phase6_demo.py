"""Single reproducible CLI demo executing all three Phase 6 attacks and self-healing recovery.

Usage (from backend/, with venv activated):
  python -m app.cli.phase6_demo
"""

import json
import uuid

from app.core.database import SessionLocal
from app.modules.orchestration.recovery import get_workflow_recovery_status
from app.modules.security.lab import (
    run_bad_work_attack,
    run_fake_reviews_attack,
    run_impersonation_attack,
    run_to_dict,
)
from app.modules.security.owners import provision_owner


def run_demo() -> dict:
    tag = uuid.uuid4().hex[:6]
    db = SessionLocal()
    try:
        owner, _ = provision_owner(db, name=f"phase6-demo-{tag}")
        imp = run_impersonation_attack(db, owner)
        fr = run_fake_reviews_attack(db, owner)
        bw = run_bad_work_attack(db, owner)

        bw_dict = run_to_dict(bw)
        wf_id = bw_dict["actual_response"]["workflow_id"]
        recovery = get_workflow_recovery_status(db, wf_id)

        runs = [run_to_dict(imp), bw_dict, run_to_dict(fr)]
        return {
            "total_attacks": len(runs),
            "passed": sum(1 for r in runs if r["passed"]),
            "attacks": [run_to_dict(imp), run_to_dict(fr), bw_dict],
            "bad_work_recovery_metrics": recovery["metrics"],
        }
    finally:
        db.close()


if __name__ == "__main__":
    print(json.dumps(run_demo(), indent=2))
