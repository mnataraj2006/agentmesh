"""Bounded automatic task reassignment and self-healing recovery using STAM."""

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ConflictError
from app.modules.audit.service import record_audit_event
from app.modules.discovery.schemas import TaskDiscoveryRequest, TaskRoleRequirement
from app.modules.discovery.service import assign_team
from app.modules.orchestration.models import ExecutionEvent
from app.modules.orchestration.service import (
    _adjust_agent_workload,
    _emit_event,
    _get_task_by_key_or_404,
    _get_workflow_tasks,
    get_workflow_detail,
    get_workflow_or_404,
)
from app.modules.trust.models import TaskOutcomeReceipt
from app.modules.trust.service import apply_receipt_to_trust


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def timeout_task(
    db: Session,
    workflow_id: str,
    task_key: str,
    *,
    actor_id: str,
    auto_recover: bool = True,
    reason: str = "Task execution timed out (infrastructure failure)",
) -> tuple[dict[str, Any], list[ExecutionEvent]]:
    """Mark an in-flight task timed_out, issue infra_failure receipt (no trust penalty), release workload."""
    wf = get_workflow_or_404(db, workflow_id)
    if wf.cancel_requested or wf.status == "cancelled":
        raise ConflictError("Workflow has been cancelled")

    task = _get_task_by_key_or_404(db, wf.id, task_key)
    if task.status not in {"assigned", "accepted", "running"}:
        raise ConflictError(f"Task '{task_key}' in status '{task.status}' cannot be timed out")

    prev_agent_id = task.assigned_agent_id
    # Release workload exactly once.
    if task.workload_delta > 0.0:
        _adjust_agent_workload(db, prev_agent_id, -task.workload_delta)
        task.workload_delta = 0.0

    task.status = "timed_out"
    task.error_message = reason
    task.completed_at = _utc_now()

    emitted: list[ExecutionEvent] = []
    # Issue infra_failure receipt bound to this attempt (zero Beta penalty!)
    if prev_agent_id is not None:
        receipt = TaskOutcomeReceipt(
            id=f"rcp_{uuid.uuid4().hex[:16]}",
            workflow_id=wf.id,
            task_id=task.id,
            attempt=task.attempt,
            agent_id=prev_agent_id,
            result_id=None,
            result_hash="0" * 64,
            verification_status="infra_failure",
            verdict_summary=reason,
            checks_json=json.dumps({"timeout": True, "penalizes_trust": False}),
        )
        db.add(receipt)
        db.flush()
        apply_receipt_to_trust(db, receipt, reason=reason)

    emitted.append(
        _emit_event(
            db,
            workflow_id=wf.id,
            task_id=task.id,
            event_type="task.timed_out",
            actor_id=actor_id,
            message=f"Task '{task_key}' attempt {task.attempt} timed out (infra_failure; trust unpenalized).",
            metadata={"task_key": task_key, "attempt": task.attempt, "agent_id": prev_agent_id},
        )
    )
    record_audit_event(
        db,
        actor_id=actor_id,
        event_type="task.timed_out",
        target_id=task.id,
        reason=reason,
        metadata={"attempt": task.attempt, "agent_id": prev_agent_id},
        commit=False,
    )
    db.commit()

    if auto_recover:
        recovery_result, rec_events = recover_failed_task(
            db, wf.id, task_key, actor_id=actor_id, reason=reason
        )
        emitted.extend(rec_events)
        return recovery_result, emitted

    return {"recovered": False, "status": "timed_out", "task_key": task_key, "attempt": task.attempt}, emitted


def recover_failed_task(
    db: Session,
    workflow_id: str,
    task_key: str,
    *,
    actor_id: str,
    reason: str = "Automatic STAM reassignment after failure",
) -> tuple[dict[str, Any], list[ExecutionEvent]]:
    """Reassign a failed/timed-out task using STAM, excluding previously failed agents."""
    wf = get_workflow_or_404(db, workflow_id)
    if wf.cancel_requested or wf.status == "cancelled":
        raise ConflictError("Workflow has been cancelled; recovery aborted")

    task = _get_task_by_key_or_404(db, wf.id, task_key)
    if task.status not in {"failed", "timed_out"}:
        raise ConflictError(f"Task '{task_key}' in status '{task.status}' does not require recovery")

    emitted: list[ExecutionEvent] = []
    failed_ids: list[str] = json.loads(task.failed_agent_ids_json or "[]")
    if task.assigned_agent_id and task.assigned_agent_id not in failed_ids:
        failed_ids.append(task.assigned_agent_id)
    task.failed_agent_ids_json = json.dumps(failed_ids)

    # Enforce bounded retry limit
    if task.attempt >= task.max_attempts:
        task.recovery_status = "exhausted"
        wf.status = "failed"
        wf.completed_at = _utc_now()
        emitted.append(
            _emit_event(
                db,
                workflow_id=wf.id,
                task_id=task.id,
                event_type="task.recovery_exhausted",
                actor_id=actor_id,
                message=f"Retry limit ({task.max_attempts}) exhausted for task '{task_key}'.",
                metadata={"task_key": task_key, "attempt": task.attempt, "failed_agent_ids": failed_ids},
            )
        )
        record_audit_event(
            db,
            actor_id=actor_id,
            event_type="task.recovery_exhausted",
            target_id=task.id,
            reason=f"Max attempts ({task.max_attempts}) reached",
            metadata={"failed_agent_ids": failed_ids},
            commit=False,
        )
        db.commit()
        return {
            "recovered": False,
            "recovery_status": "exhausted",
            "task_key": task_key,
            "attempt": task.attempt,
            "max_attempts": task.max_attempts,
            "failed_agent_ids": failed_ids,
        }, emitted

    # Ensure workload from previous attempt is released exactly once
    if task.workload_delta > 0.0:
        _adjust_agent_workload(db, task.assigned_agent_id, -task.workload_delta)
        task.workload_delta = 0.0

    # Also avoid assigning agents already actively holding other tasks in this workflow
    sibling_tasks = _get_workflow_tasks(db, wf.id)
    active_siblings = [
        t.assigned_agent_id
        for t in sibling_tasks
        if t.id != task.id and t.assigned_agent_id and t.status in {"assigned", "accepted", "running"}
    ]
    exclude_ids = sorted(set(failed_ids) | set(active_siblings) | ({wf.coordinator_agent_id} if wf.coordinator_agent_id else set()))

    stam_req = TaskDiscoveryRequest(
        task_ref=f"{wf.task_ref}-retry-{task.attempt + 1}",
        title=f"Recovery for {task.task_key}",
        description=task.description,
        roles=[
            TaskRoleRequirement(
                role_name=task.task_key,
                description=task.description,
                required_capabilities=json.loads(task.required_capabilities_json or "[]"),
                required_permissions=json.loads(task.required_permissions_json or "[]"),
            )
        ],
        exclude_agent_ids=exclude_ids,
        algorithm="hungarian",
    )
    assignment_resp = assign_team(
        db,
        stam_req,
        requester_agent_id=wf.coordinator_agent_id or actor_id,
    )
    if not assignment_resp.feasible or not assignment_resp.assignments:
        task.recovery_status = "infeasible"
        wf.status = "failed"
        wf.completed_at = _utc_now()
        emitted.append(
            _emit_event(
                db,
                workflow_id=wf.id,
                task_id=task.id,
                event_type="task.recovery_infeasible",
                actor_id=actor_id,
                message=f"No eligible replacement agent found for task '{task_key}': {assignment_resp.reason}",
                metadata={"excluded_agent_ids": exclude_ids},
            )
        )
        record_audit_event(
            db,
            actor_id=actor_id,
            event_type="task.recovery_infeasible",
            target_id=task.id,
            reason=assignment_resp.reason,
            metadata={"excluded_agent_ids": exclude_ids},
            commit=False,
        )
        db.commit()
        return {
            "recovered": False,
            "recovery_status": "infeasible",
            "task_key": task_key,
            "attempt": task.attempt,
            "excluded_agent_ids": exclude_ids,
            "reason": assignment_resp.reason,
        }, emitted

    chosen = assignment_resp.assignments[0]
    settings = get_settings()
    delta = settings.orchestration_task_workload_delta

    task.attempt += 1
    task.assigned_agent_id = chosen.agent_id
    task.assignment_score = chosen.score.suitability_score
    task.workload_delta = delta
    task.status = "assigned"
    task.recovery_status = "reassigned"
    task.error_message = None
    task.accepted_at = None
    task.started_at = None
    task.completed_at = None
    _adjust_agent_workload(db, chosen.agent_id, delta)

    wf.status = "running"
    wf.completed_at = None

    emitted.append(
        _emit_event(
            db,
            workflow_id=wf.id,
            task_id=task.id,
            event_type="task.reassigned",
            actor_id=actor_id,
            message=(
                f"Task '{task_key}' reassigned to '{chosen.agent_name}' "
                f"(attempt {task.attempt}/{task.max_attempts}, excluded={failed_ids})."
            ),
            metadata={
                "task_key": task_key,
                "new_agent_id": chosen.agent_id,
                "attempt": task.attempt,
                "failed_agent_ids": failed_ids,
                "reason": reason,
            },
        )
    )
    record_audit_event(
        db,
        actor_id=actor_id,
        event_type="task.reassigned",
        target_id=task.id,
        reason=reason,
        metadata={
            "new_agent_id": chosen.agent_id,
            "attempt": task.attempt,
            "failed_agent_ids": failed_ids,
        },
        commit=False,
    )
    db.commit()

    return {
        "recovered": True,
        "recovery_status": "reassigned",
        "task_key": task_key,
        "attempt": task.attempt,
        "max_attempts": task.max_attempts,
        "new_agent_id": chosen.agent_id,
        "failed_agent_ids": failed_ids,
    }, emitted


def get_workflow_recovery_status(db: Session, workflow_id: str) -> dict[str, Any]:
    detail = get_workflow_detail(db, workflow_id)
    receipts = list(
        db.query(TaskOutcomeReceipt)
        .filter_by(workflow_id=workflow_id)
        .order_by(TaskOutcomeReceipt.issued_at.asc())
        .all()
    )
    total_reassignments = sum(max(0, t.attempt - 1) for t in detail.tasks)
    recovered_tasks = sum(1 for t in detail.tasks if t.recovery_status == "recovered")
    exhausted_tasks = sum(1 for t in detail.tasks if t.recovery_status == "exhausted")
    return {
        "workflow_id": detail.id,
        "workflow_status": detail.status,
        "cancel_requested": detail.cancel_requested,
        "metrics": {
            "total_tasks": len(detail.tasks),
            "total_reassignments": total_reassignments,
            "recovered_tasks": recovered_tasks,
            "exhausted_tasks": exhausted_tasks,
            "total_receipts": len(receipts),
        },
        "tasks": [
            {
                "task_key": t.task_key,
                "status": t.status,
                "assigned_agent_id": t.assigned_agent_id,
                "attempt": t.attempt,
                "max_attempts": t.max_attempts,
                "failed_agent_ids": t.failed_agent_ids,
                "recovery_status": t.recovery_status,
            }
            for t in detail.tasks
        ],
        "receipts": [
            {
                "id": r.id,
                "task_id": r.task_id,
                "attempt": r.attempt,
                "agent_id": r.agent_id,
                "verification_status": r.verification_status,
                "result_hash": r.result_hash,
                "verdict_summary": r.verdict_summary,
            }
            for r in receipts
        ],
    }
