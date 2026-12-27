"""Reproducible CLI demo for Phase 5 Bayesian trust progression and independent verification.

Usage (from backend/, with venv activated):
  python -m app.cli.phase5_demo
"""

import json
import uuid

from app.clients.agent_client import AgentKeypair
from app.core.database import SessionLocal
from app.modules.orchestration.invoice_domain import normalize_invoices_and_pos
from app.modules.orchestration.schemas import (
    TaskResultSubmissionPayload,
    WorkflowCreateRequest,
    WorkflowTaskCreate,
)
from app.modules.orchestration.service import (
    accept_task,
    create_workflow,
    schedule_workflow_via_stam,
    submit_task_result,
)
from app.modules.registry.schemas import AgentCreateRequest
from app.modules.registry.service import register_agent
from app.modules.security.owners import provision_owner
from app.modules.trust.service import get_agent_trust_response


def run_demo() -> dict:
    tag = uuid.uuid4().hex[:6]
    db = SessionLocal()
    try:
        owner, _ = provision_owner(db, name=f"phase5-demo-{tag}")
        coord_kp = AgentKeypair.generate()
        good_kp = AgentKeypair.generate()
        bad_kp = AgentKeypair.generate()

        coord = register_agent(
            db, owner,
            AgentCreateRequest(
                name=f"p5-coord-{tag}", role="Coordinator",
                capabilities=["coordination"], permissions=["task.assign"],
                public_key_pem=coord_kp.public_key_pem,
            ),
        )
        good_agent = register_agent(
            db, owner,
            AgentCreateRequest(
                name=f"p5-honest-{tag}", role="Normalizer",
                capabilities=["invoice_normalization"], permissions=["task.accept", "task.submit"],
                public_key_pem=good_kp.public_key_pem,
            ),
        )
        bad_agent = register_agent(
            db, owner,
            AgentCreateRequest(
                name=f"p5-sloppy-{tag}", role="Normalizer",
                capabilities=["invoice_normalization"], permissions=["task.accept", "task.submit"],
                public_key_pem=bad_kp.public_key_pem,
            ),
        )

        cold_start_good = get_agent_trust_response(db, good_agent.id).model_dump(mode="json")
        raw_input = {
            "purchase_orders": [
                {
                    "po_number": "PO-500",
                    "vendor": "Acme",
                    "currency": "USD",
                    "tax_rate": "0.10",
                    "line_items": [{"sku": "A1", "qty": "2", "unit_price": "50.00"}],
                }
            ],
            "invoices": [
                {
                    "invoice_id": "INV-500",
                    "po_number": "PO-500",
                    "vendor": "Acme",
                    "currency": "USD",
                    "tax_rate": "0.10",
                    "line_items": [{"sku": "A1", "qty": "2", "unit_price": "55.00"}],
                }
            ],
        }

        def _run_single_task(wf_suffix: str, force_bad: bool) -> tuple[str, str]:
            detail, _ = create_workflow(
                db, owner,
                WorkflowCreateRequest(
                    task_ref=f"p5-{tag}-{wf_suffix}",
                    title=f"P5 Trust Demo ({wf_suffix})",
                    context=raw_input,
                    tasks=[
                        WorkflowTaskCreate(
                            task_key="normalize",
                            role_name="normalization",
                            required_capabilities=["invoice_normalization"],
                            required_permissions=["task.accept", "task.submit"],
                            input_payload=raw_input,
                        )
                    ],
                ),
            )
            scheduled, _ = schedule_workflow_via_stam(db, detail.id, coordinator_agent_id=coord.id)
            assigned_id = scheduled.tasks[0].assigned_agent_id
            assert assigned_id is not None
            accept_task(db, detail.id, "normalize", agent_id=assigned_id)

            out = normalize_invoices_and_pos(raw_input)
            if force_bad:
                # Tamper with totals while falsely claiming verified=True
                out["normalized_invoices"][0]["computed_total"] = "0.00"
                out["verified"] = True

            submit_task_result(
                db, detail.id, "normalize", agent_id=assigned_id,
                submission=TaskResultSubmissionPayload(
                    status="completed", execution_mode="deterministic_offline", output=out
                ),
            )
            return detail.id, assigned_id

        # Honest run builds trust (alpha increases: Beta(2,2) -> Beta(3,2) -> mean 0.600)
        wf1, chosen_1 = _run_single_task("honest-1", force_bad=False)
        after_1 = get_agent_trust_response(db, chosen_1).model_dump(mode="json")

        # Next run automatically selects the higher-trust agent; inject bad output -> beta increases!
        wf2, chosen_2 = _run_single_task("tampered-2", force_bad=True)
        after_2 = get_agent_trust_response(db, chosen_2).model_dump(mode="json")

        return {
            "cold_start": {
                "alpha": cold_start_good["alpha"],
                "beta": cold_start_good["beta"],
                "posterior_mean": cold_start_good["posterior_mean"],
                "ci_90": [cold_start_good["ci_low"], cold_start_good["ci_high"]],
                "confidence": cold_start_good["confidence"],
            },
            "after_verified_success": {
                "workflow_id": wf1,
                "agent_id": chosen_1,
                "alpha": after_1["alpha"],
                "beta": after_1["beta"],
                "posterior_mean": after_1["posterior_mean"],
                "ci_90": [after_1["ci_low"], after_1["ci_high"]],
                "confidence": after_1["confidence"],
            },
            "after_attributable_failure": {
                "workflow_id": wf2,
                "agent_id": chosen_2,
                "alpha": after_2["alpha"],
                "beta": after_2["beta"],
                "posterior_mean": after_2["posterior_mean"],
                "ci_90": [after_2["ci_low"], after_2["ci_high"]],
                "confidence": after_2["confidence"],
            },
            "untouched_peer_still_cold_start": get_agent_trust_response(
                db, bad_agent.id if chosen_1 == good_agent.id else good_agent.id
            ).is_cold_start,
        }
    finally:
        db.close()


if __name__ == "__main__":
    print(json.dumps(run_demo(), indent=2))
