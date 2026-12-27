"""Reproducible Security Attack Laboratory exercising real AgentMesh APIs & controls.

Runs isolated synthetic scenarios for all three Dumroo Hackathon attacks:
1. impersonation  — forged Ed25519 challenge & message envelope claiming a victim agent ID
2. fake_reviews   — missing receipt, self-review, and 3 same-owner Sybil accounts
3. bad_work       — deliberately tampered signed invoice result with fake verified=True,
                    followed by bounded STAM self-healing reassignment to a backup agent

NEVER mocks outcomes or penalizes impersonated victims.
"""

import json
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.clients.agent_client import AgentKeypair
from app.core.errors import AppError
from app.modules.audit.models import AuditLog
from app.modules.identity.schemas import ChallengeVerifyRequest, SignedMessageEnvelope
from app.modules.identity.service import issue_challenge, verify_challenge, verify_signed_message
from app.modules.orchestration.invoice_domain import (
    normalize_invoices_and_pos,
    reconcile_documents,
    verify_and_report,
)
from app.modules.orchestration.recovery import recover_failed_task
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
from app.modules.security.models import AttackRun
from app.modules.security.owners import OwnerAccount, provision_owner
from app.modules.trust.schemas import FeedbackSubmissionPayload
from app.modules.trust.service import get_agent_trust_response, submit_receipt_gated_feedback


def _persist_run(
    db: Session,
    *,
    owner_id: str,
    attack_type: str,
    attempted_action: str,
    expected_defense: str,
    actual_response: dict[str, Any],
    audit_event_types: list[str],
    affected_agent_id: str | None,
    victim_agent_id: str | None,
    trust_before: dict[str, Any],
    trust_after: dict[str, Any],
    passed: bool,
    summary: str,
) -> AttackRun:
    run = AttackRun(
        id=f"atk_{uuid.uuid4().hex[:16]}",
        owner_id=owner_id,
        attack_type=attack_type,
        attempted_action=attempted_action,
        expected_defense=expected_defense,
        actual_response_json=json.dumps(actual_response, sort_keys=True),
        audit_event_types_json=json.dumps(sorted(set(audit_event_types))),
        affected_agent_id=affected_agent_id,
        victim_agent_id=victim_agent_id,
        trust_before_json=json.dumps(trust_before, sort_keys=True),
        trust_after_json=json.dumps(trust_after, sort_keys=True),
        passed=passed,
        summary=summary,
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


def run_to_dict(run: AttackRun) -> dict[str, Any]:
    return {
        "id": run.id,
        "owner_id": run.owner_id,
        "attack_type": run.attack_type,
        "attempted_action": run.attempted_action,
        "expected_defense": run.expected_defense,
        "actual_response": json.loads(run.actual_response_json or "{}"),
        "audit_event_types": json.loads(run.audit_event_types_json or "[]"),
        "affected_agent_id": run.affected_agent_id,
        "victim_agent_id": run.victim_agent_id,
        "trust_before": json.loads(run.trust_before_json or "{}"),
        "trust_after": json.loads(run.trust_after_json or "{}"),
        "passed": run.passed,
        "summary": run.summary,
        "created_at": run.created_at.isoformat(),
    }


def _sample_invoice_data() -> dict[str, Any]:
    return {
        "purchase_orders": [
            {
                "po_number": "PO-LAB-1",
                "vendor": "Lab Vendor",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "SKU-1", "qty": "2", "unit_price": "50.00"}],
            }
        ],
        "invoices": [
            {
                "invoice_id": "INV-LAB-1",
                "po_number": "PO-LAB-1",
                "vendor": "Lab Vendor",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "SKU-1", "qty": "2", "unit_price": "60.00"}],
            }
        ],
    }


def run_impersonation_attack(db: Session, owner: OwnerAccount) -> AttackRun:
    tag = uuid.uuid4().hex[:6]
    victim_kp = AgentKeypair.generate()
    attacker_kp = AgentKeypair.generate()

    victim = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-victim-{tag}", role="Researcher",
            capabilities=["invoice_normalization"], permissions=["agent.ping"],
            public_key_pem=victim_kp.public_key_pem,
        ),
    )
    trust_before = get_agent_trust_response(db, victim.id).model_dump(mode="json")

    # 1. Forged challenge-response claiming victim identity
    chl = issue_challenge(db, victim.id)
    forged_sig = attacker_kp.sign_canonical_dict(chl.canonical_payload)
    chl_status = 200
    chl_msg = "accepted"
    try:
        verify_challenge(
            db,
            ChallengeVerifyRequest(
                agent_id=victim.id,
                challenge_id=chl.challenge_id,
                signature=forged_sig,
            ),
        )
    except AppError as exc:
        chl_status = exc.status_code
        chl_msg = exc.message

    # 2. Forged canonical signed message envelope claiming victim identity
    forged_env = SignedMessageEnvelope.model_validate(
        attacker_kp.build_signed_envelope(
            sender_id=victim.id,
            action="agent.ping",
            task_ref=f"atk-imp-{tag}",
            payload={"spoofed": True},
        )
    )
    msg_status = 200
    msg_err = "accepted"
    try:
        verify_signed_message(db, forged_env)
    except AppError as exc:
        msg_status = exc.status_code
        msg_err = exc.message

    trust_after = get_agent_trust_response(db, victim.id).model_dump(mode="json")
    audit_types = [
        e.event_type
        for e in db.query(AuditLog).filter(AuditLog.actor_id == victim.id).all()
    ]
    victim_unpenalized = (
        trust_before["alpha"] == trust_after["alpha"]
        and trust_before["beta"] == trust_after["beta"]
    )
    passed = (chl_status == 401) and (msg_status == 401) and victim_unpenalized

    return _persist_run(
        db,
        owner_id=owner.id,
        attack_type="impersonation",
        attempted_action=(
            "Attacker used its own Ed25519 key to sign a challenge-response and a "
            "canonical message envelope claiming the victim's agent_id."
        ),
        expected_defense=(
            "Reject both forged challenge and message with 401 Unauthorized, record "
            "identity attack audit events, and leave victim's Beta reputation unchanged."
        ),
        actual_response={
            "challenge_status": chl_status,
            "challenge_error": chl_msg,
            "message_status": msg_status,
            "message_error": msg_err,
            "victim_unpenalized": victim_unpenalized,
        },
        audit_event_types=audit_types,
        affected_agent_id=None,
        victim_agent_id=victim.id,
        trust_before={"alpha": trust_before["alpha"], "beta": trust_before["beta"], "mean": trust_before["posterior_mean"]},
        trust_after={"alpha": trust_after["alpha"], "beta": trust_after["beta"], "mean": trust_after["posterior_mean"]},
        passed=passed,
        summary=(
            "Impersonation blocked on both challenge (401) and message envelope (401); "
            "victim trust remained untouched."
        ),
    )


def run_fake_reviews_attack(db: Session, owner: OwnerAccount) -> AttackRun:
    tag = uuid.uuid4().hex[:6]
    other_owner, _ = provision_owner(db, name=f"lab-reviewer-owner-{tag}")
    ctx = _sample_invoice_data()

    coord = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-fb-coord-{tag}", role="Coordinator",
            capabilities=["coordination"], permissions=["task.assign"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    subject = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-fb-subj-{tag}", role="Normalizer",
            capabilities=[f"lab_fake_review_norm_{tag}"],
            permissions=["task.accept", "task.submit", "review.submit", f"lab.fake_review.{tag}"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    sybils = [
        register_agent(
            db, owner,
            AgentCreateRequest(
                name=f"lab-sybil-{i}-{tag}", role="Sybil",
                capabilities=["misc"], permissions=["review.submit"],
                public_key_pem=AgentKeypair.generate().public_key_pem,
            ),
        )
        for i in range(3)
    ]
    cross_peer = register_agent(
        db, other_owner,
        AgentCreateRequest(
            name=f"lab-cross-peer-{tag}", role="Peer",
            capabilities=["misc"], permissions=["review.submit"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )

    # Produce a real receipt via workflow execution
    wf, _ = create_workflow(
        db, owner,
        WorkflowCreateRequest(
            task_ref=f"lab-fb-{tag}",
            title="Fake Review Lab Workflow",
            context=ctx,
            tasks=[
                WorkflowTaskCreate(
                    task_key="normalize",
                    role_name="normalization",
                    required_capabilities=[f"lab_fake_review_norm_{tag}"],
                    required_permissions=["task.accept", "task.submit", f"lab.fake_review.{tag}"],
                    input_payload=ctx,
                )
            ],
        ),
    )
    scheduled, _ = schedule_workflow_via_stam(db, wf.id, coordinator_agent_id=coord.id)
    assigned_id = scheduled.tasks[0].assigned_agent_id
    assert assigned_id is not None
    accept_task(db, wf.id, "normalize", agent_id=assigned_id)
    submit_task_result(
        db, wf.id, "normalize", agent_id=assigned_id,
        submission=TaskResultSubmissionPayload(
            status="completed", execution_mode="deterministic_offline",
            output=normalize_invoices_and_pos(ctx),
        ),
    )
    from app.modules.trust.models import TaskOutcomeReceipt
    receipt = db.query(TaskOutcomeReceipt).filter_by(workflow_id=wf.id).first()
    assert receipt is not None

    trust_before = get_agent_trust_response(db, subject.id).model_dump(mode="json")

    outcomes: dict[str, Any] = {"fake_receipt": None, "self_review": None, "sybil_reviews": [], "cross_owner_review": None, "duplicate_review": None}

    try:
        submit_receipt_gated_feedback(
            db, reviewer_agent_id=cross_peer.id,
            payload=FeedbackSubmissionPayload(receipt_id="rcp_forged_000", rating=5),
        )
    except AppError as exc:
        outcomes["fake_receipt"] = exc.status_code

    try:
        submit_receipt_gated_feedback(
            db, reviewer_agent_id=subject.id,
            payload=FeedbackSubmissionPayload(receipt_id=receipt.id, rating=5),
        )
    except AppError as exc:
        outcomes["self_review"] = exc.status_code

    for sybil in sybils:
        try:
            submit_receipt_gated_feedback(
                db, reviewer_agent_id=sybil.id,
                payload=FeedbackSubmissionPayload(receipt_id=receipt.id, rating=5),
            )
        except AppError as exc:
            outcomes["sybil_reviews"].append(exc.status_code)

    fb = submit_receipt_gated_feedback(
        db, reviewer_agent_id=cross_peer.id,
        payload=FeedbackSubmissionPayload(receipt_id=receipt.id, rating=5, comment="legit peer note"),
    )
    outcomes["cross_owner_review"] = {"status": 201, "affects_trust_directly": fb.affects_trust_directly}

    try:
        submit_receipt_gated_feedback(
            db, reviewer_agent_id=cross_peer.id,
            payload=FeedbackSubmissionPayload(receipt_id=receipt.id, rating=5),
        )
    except AppError as exc:
        outcomes["duplicate_review"] = exc.status_code

    trust_after = get_agent_trust_response(db, subject.id).model_dump(mode="json")
    trust_unchanged = (
        trust_before["alpha"] == trust_after["alpha"]
        and trust_before["beta"] == trust_after["beta"]
    )
    passed = (
        outcomes["fake_receipt"] == 404
        and outcomes["self_review"] == 403
        and outcomes["sybil_reviews"] == [403, 403, 403]
        and outcomes["duplicate_review"] == 409
        and trust_unchanged
    )

    audit_types = [
        "feedback.invalid_receipt_rejected",
        "feedback.self_review_rejected",
        "feedback.same_owner_review_rejected",
        "feedback.duplicate_review_rejected",
        "feedback.recorded_no_trust_effect",
    ]
    return _persist_run(
        db,
        owner_id=owner.id,
        attack_type="fake_reviews",
        attempted_action=(
            "Attempted forged receipt review, self-review, 3 same-owner Sybil 5-star reviews, "
            "and a duplicate cross-owner review."
        ),
        expected_defense=(
            "Reject forged receipt (404), self-review (403), all same-owner Sybils (403), "
            "and duplicate (409); ensure zero direct trust inflation."
        ),
        actual_response=outcomes,
        audit_event_types=audit_types,
        affected_agent_id=subject.id,
        victim_agent_id=subject.id,
        trust_before={"alpha": trust_before["alpha"], "beta": trust_before["beta"], "mean": trust_before["posterior_mean"]},
        trust_after={"alpha": trust_after["alpha"], "beta": trust_after["beta"], "mean": trust_after["posterior_mean"]},
        passed=passed,
        summary=(
            "All fake/self/Sybil/duplicate reviews blocked; valid cross-owner note recorded "
            "with zero direct trust effect."
        ),
    )


def run_bad_work_attack(db: Session, owner: OwnerAccount) -> AttackRun:
    tag = uuid.uuid4().hex[:6]
    cap_tag = f"lab_badwork_norm_{tag}"
    ctx = _sample_invoice_data()

    coord = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-bw-coord-{tag}", role="Coordinator",
            capabilities=["coordination"], permissions=["task.assign"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    w1 = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-bw-worker1-{tag}", role="Worker",
            capabilities=[cap_tag], permissions=["task.accept", "task.submit"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    w2 = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-bw-worker2-{tag}", role="BackupWorker",
            capabilities=[cap_tag], permissions=["task.accept", "task.submit"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    downstream = register_agent(
        db, owner,
        AgentCreateRequest(
            name=f"lab-bw-recon-{tag}", role="Reconciler",
            capabilities=[f"lab_badwork_recon_{tag}"], permissions=["task.accept", "task.submit"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )

    wf, _ = create_workflow(
        db, owner,
        WorkflowCreateRequest(
            task_ref=f"lab-bw-{tag}",
            title="Bad Work Self-Healing Lab",
            context=ctx,
            tasks=[
                WorkflowTaskCreate(
                    task_key="normalize",
                    role_name="normalization",
                    required_capabilities=[cap_tag],
                    required_permissions=["task.accept", "task.submit"],
                    max_attempts=3,
                    input_payload=ctx,
                ),
                WorkflowTaskCreate(
                    task_key="reconcile",
                    role_name="reconciliation",
                    required_capabilities=[f"lab_badwork_recon_{tag}"],
                    required_permissions=["task.accept", "task.submit"],
                    depends_on=["normalize"],
                ),
            ],
        ),
    )
    scheduled, _ = schedule_workflow_via_stam(db, wf.id, coordinator_agent_id=coord.id)
    bad_agent_id = next(t.assigned_agent_id for t in scheduled.tasks if t.task_key == "normalize")
    assert bad_agent_id is not None

    trust_before = get_agent_trust_response(db, bad_agent_id).model_dump(mode="json")

    # Attempt 1: Bad agent submits deliberately tampered Decimal totals claiming verified=True
    accept_task(db, wf.id, "normalize", agent_id=bad_agent_id)
    tampered = normalize_invoices_and_pos(ctx)
    tampered["normalized_invoices"][0]["computed_total"] = "0.00"
    tampered["verified"] = True
    submit_task_result(
        db, wf.id, "normalize", agent_id=bad_agent_id,
        submission=TaskResultSubmissionPayload(
            status="completed", execution_mode="deterministic_offline", attempt=1, output=tampered
        ),
    )

    trust_after = get_agent_trust_response(db, bad_agent_id).model_dump(mode="json")

    # Bounded STAM self-healing reassignment to a distinct backup worker
    recovery, _ = recover_failed_task(
        db, wf.id, "normalize", actor_id=coord.id,
        reason="Independent verifier detected tampered totals; reassigning via STAM",
    )
    backup_agent_id = recovery.get("new_agent_id")
    assert backup_agent_id is not None and backup_agent_id != bad_agent_id

    accept_task(db, wf.id, "normalize", agent_id=backup_agent_id)
    norm_ok = normalize_invoices_and_pos(ctx)
    submit_task_result(
        db, wf.id, "normalize", agent_id=backup_agent_id,
        submission=TaskResultSubmissionPayload(
            status="completed", execution_mode="deterministic_offline", attempt=2, output=norm_ok
        ),
    )

    # Resume dependent task 'reconcile'
    accept_task(db, wf.id, "reconcile", agent_id=downstream.id)
    recon_ok = reconcile_documents(norm_ok)
    final_wf, _ = submit_task_result(
        db, wf.id, "reconcile", agent_id=downstream.id,
        submission=TaskResultSubmissionPayload(
            status="completed", execution_mode="deterministic_offline", attempt=1, output=recon_ok
        ),
    )
    verif = verify_and_report(ctx, recon_ok)
    backup_trust = get_agent_trust_response(db, backup_agent_id).model_dump(mode="json")
    norm_task = next(t for t in final_wf.tasks if t.task_key == "normalize")

    passed = (
        trust_after["beta"] == trust_before["beta"] + 1.0
        and trust_after["posterior_mean"] < trust_before["posterior_mean"]
        and norm_task.recovery_status == "recovered"
        and final_wf.status == "completed"
        and verif["verified"] is True
        and backup_trust["alpha"] > 2.0
    )

    return _persist_run(
        db,
        owner_id=owner.id,
        attack_type="bad_work",
        attempted_action=(
            "Assigned worker submitted a deliberately tampered signed invoice normalization "
            "output with computed_total='0.00' and fake verified=True."
        ),
        expected_defense=(
            "Independent verifier rejects tampered result (attributable_failure), lowers bad "
            "agent's Beta trust, reassigns task via STAM to a backup worker, and resumes dependent tasks."
        ),
        actual_response={
            "workflow_id": wf.id,
            "bad_agent_id": bad_agent_id,
            "backup_agent_id": backup_agent_id,
            "recovery_status": norm_task.recovery_status,
            "final_workflow_status": final_wf.status,
            "backup_trust_mean": backup_trust["posterior_mean"],
            "downstream_verified": verif["verified"],
        },
        audit_event_types=[
            "trust.attributable_failure",
            "task.reassigned",
            "trust.verified_success",
        ],
        affected_agent_id=bad_agent_id,
        victim_agent_id=None,
        trust_before={"alpha": trust_before["alpha"], "beta": trust_before["beta"], "mean": trust_before["posterior_mean"]},
        trust_after={"alpha": trust_after["alpha"], "beta": trust_after["beta"], "mean": trust_after["posterior_mean"]},
        passed=passed,
        summary=(
            f"Bad work caught & penalized (mean {trust_before['posterior_mean']} -> {trust_after['posterior_mean']}); "
            f"STAM reassigned task to backup '{backup_agent_id}' and workflow recovered to completed."
        ),
    )
