"""Orchestration service managing persistent DAG workflows, STAM scheduling, and lifecycle."""

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, ForbiddenError, NotFoundError
from app.modules.audit.service import record_audit_event
from app.modules.discovery.schemas import TaskDiscoveryRequest, TaskRoleRequirement
from app.modules.discovery.service import assign_team
from app.modules.orchestration.dag import DagNode, topological_levels
from app.modules.orchestration.models import ExecutionEvent, TaskResult, Workflow, WorkflowTask
from app.modules.orchestration.schemas import (
    ExecutionEventResponse,
    TaskResultResponse,
    TaskResultSubmissionPayload,
    WorkflowCreateRequest,
    WorkflowDetailResponse,
    WorkflowTaskResponse,
)
from app.modules.registry.models import AgentProfile
from app.modules.security.owners import OwnerAccount
from app.modules.verification.service import issue_receipt_and_update_trust


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _clamp_workload(value: float) -> float:
    return round(max(0.0, min(1.0, value)), 4)


def _emit_event(
    db: Session,
    *,
    workflow_id: str,
    event_type: str,
    actor_id: str,
    message: str,
    task_id: str | None = None,
    metadata: dict[str, Any] | None = None,
    commit: bool = False,
) -> ExecutionEvent:
    ev = ExecutionEvent(
        id=f"ev_{uuid.uuid4().hex}",
        workflow_id=workflow_id,
        task_id=task_id,
        event_type=event_type,
        actor_id=actor_id,
        message=message,
        metadata_json=json.dumps(metadata or {}, sort_keys=True),
    )
    db.add(ev)
    if commit:
        db.commit()
        db.refresh(ev)
    else:
        db.flush()
    return ev


def event_to_dict(ev: ExecutionEvent) -> dict[str, Any]:
    return {
        "id": ev.id,
        "workflow_id": ev.workflow_id,
        "task_id": ev.task_id,
        "event_type": ev.event_type,
        "actor_id": ev.actor_id,
        "message": ev.message,
        "metadata": json.loads(ev.metadata_json or "{}"),
        "created_at": ev.created_at.isoformat(),
    }


def _adjust_agent_workload(db: Session, agent_id: str | None, delta: float) -> None:
    if not agent_id or delta == 0.0:
        return
    agent = db.get(AgentProfile, agent_id)
    if agent is None:
        return
    agent.current_workload = _clamp_workload(agent.current_workload + delta)


def _build_dag_nodes(tasks: list[WorkflowTask]) -> list[DagNode]:
    return [
        DagNode(
            task_key=t.task_key,
            depends_on=tuple(json.loads(t.depends_on_json or "[]")),
            timeout_seconds=t.timeout_seconds,
        )
        for t in tasks
    ]


def get_workflow_or_404(db: Session, workflow_id: str) -> Workflow:
    wf = db.get(Workflow, workflow_id)
    if wf is None:
        raise NotFoundError(f"Workflow '{workflow_id}' not found")
    return wf


def _get_workflow_tasks(db: Session, workflow_id: str) -> list[WorkflowTask]:
    return list(
        db.scalars(
            select(WorkflowTask)
            .where(WorkflowTask.workflow_id == workflow_id)
            .order_by(WorkflowTask.created_at.asc(), WorkflowTask.task_key.asc())
        ).all()
    )


def _get_task_by_key_or_404(db: Session, workflow_id: str, task_key: str) -> WorkflowTask:
    task = db.scalar(
        select(WorkflowTask).where(
            WorkflowTask.workflow_id == workflow_id,
            WorkflowTask.task_key == task_key,
        )
    )
    if task is None:
        raise NotFoundError(f"Task '{task_key}' not found in workflow '{workflow_id}'")
    return task


def create_workflow(
    db: Session,
    owner: OwnerAccount,
    req: WorkflowCreateRequest,
) -> tuple[WorkflowDetailResponse, list[ExecutionEvent]]:
    existing = db.scalar(select(Workflow).where(Workflow.task_ref == req.task_ref))
    if existing is not None:
        raise ConflictError(f"Workflow with task_ref '{req.task_ref}' already exists")

    # Validate DAG acyclicity and dependency references before persisting.
    nodes = [
        DagNode(
            task_key=t.task_key,
            depends_on=tuple(t.depends_on),
            timeout_seconds=t.timeout_seconds,
        )
        for t in req.tasks
    ]
    levels = topological_levels(nodes)

    wf = Workflow(
        id=f"wf_{uuid.uuid4().hex[:16]}",
        task_ref=req.task_ref,
        title=req.title,
        description=req.description,
        owner_id=owner.id,
        status="created",
        context_json=json.dumps(req.context),
        timeout_seconds=req.timeout_seconds,
        cancel_requested=False,
    )
    db.add(wf)
    db.flush()

    for t_spec in req.tasks:
        db.add(
            WorkflowTask(
                id=f"tsk_{uuid.uuid4().hex[:16]}",
                workflow_id=wf.id,
                task_key=t_spec.task_key,
                role_name=t_spec.role_name,
                description=t_spec.description,
                required_capabilities_json=json.dumps(t_spec.required_capabilities),
                required_permissions_json=json.dumps(t_spec.required_permissions),
                depends_on_json=json.dumps(t_spec.depends_on),
                status="pending",
                max_attempts=t_spec.max_attempts,
                timeout_seconds=t_spec.timeout_seconds,
                input_payload_json=json.dumps(t_spec.input_payload),
            )
        )

    ev = _emit_event(
        db,
        workflow_id=wf.id,
        event_type="workflow.created",
        actor_id=owner.id,
        message=f"Workflow '{wf.title}' created with {len(req.tasks)} task(s) across {len(levels)} DAG wave(s).",
        metadata={"task_ref": wf.task_ref, "dag_levels": levels},
    )
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="workflow.created",
        target_id=wf.id,
        reason="Owner created multi-agent DAG workflow",
        metadata={"task_ref": wf.task_ref, "task_count": len(req.tasks), "dag_levels": levels},
        commit=False,
    )
    db.commit()
    return get_workflow_detail(db, wf.id), [ev]


def schedule_workflow_via_stam(
    db: Session,
    workflow_id: str,
    *,
    coordinator_agent_id: str,
) -> tuple[WorkflowDetailResponse, list[ExecutionEvent]]:
    """Discover distinct collaborators automatically via STAM and assign all DAG tasks."""
    wf = get_workflow_or_404(db, workflow_id)
    if wf.cancel_requested or wf.status == "cancelled":
        raise ConflictError("Workflow has been cancelled and cannot be scheduled")
    if wf.status not in {"created"}:
        raise ConflictError(f"Workflow in status '{wf.status}' cannot be scheduled again")

    tasks = _get_workflow_tasks(db, wf.id)
    settings = get_settings()
    roles = [
        TaskRoleRequirement(
            role_name=t.task_key,
            description=t.description,
            required_capabilities=json.loads(t.required_capabilities_json or "[]"),
            required_permissions=json.loads(t.required_permissions_json or "[]"),
        )
        for t in tasks
    ]
    stam_req = TaskDiscoveryRequest(
        task_ref=wf.task_ref,
        title=wf.title,
        description=wf.description,
        roles=roles,
        exclude_agent_ids=[coordinator_agent_id],
        algorithm="hungarian",
    )
    assignment_resp = assign_team(
        db,
        stam_req,
        requester_agent_id=coordinator_agent_id,
    )

    emitted: list[ExecutionEvent] = []
    if not assignment_resp.feasible:
        wf.status = "failed"
        wf.coordinator_agent_id = coordinator_agent_id
        ev = _emit_event(
            db,
            workflow_id=wf.id,
            event_type="workflow.schedule_infeasible",
            actor_id=coordinator_agent_id,
            message=assignment_resp.reason,
            metadata={"unfilled_roles": assignment_resp.unfilled_roles},
        )
        emitted.append(ev)
        record_audit_event(
            db,
            actor_id=coordinator_agent_id,
            event_type="workflow.schedule_failed",
            target_id=wf.id,
            reason=assignment_resp.reason,
            commit=False,
        )
        db.commit()
        raise ConflictError(assignment_resp.reason, details={"unfilled_roles": assignment_resp.unfilled_roles})

    assignment_map = {a.role_name: a for a in assignment_resp.assignments}
    now = _utc_now()
    wf.coordinator_agent_id = coordinator_agent_id
    wf.status = "scheduled"
    wf.started_at = now

    delta = settings.orchestration_task_workload_delta
    for t in tasks:
        chosen = assignment_map[t.task_key]
        t.assigned_agent_id = chosen.agent_id
        t.assignment_score = chosen.score.suitability_score
        t.workload_delta = delta
        t.status = "assigned"
        _adjust_agent_workload(db, chosen.agent_id, delta)
        emitted.append(
            _emit_event(
                db,
                workflow_id=wf.id,
                task_id=t.id,
                event_type="task.assigned",
                actor_id=coordinator_agent_id,
                message=f"STAM assigned task '{t.task_key}' to '{chosen.agent_name}' (suitability={chosen.score.suitability_score:.3f}).",
                metadata={
                    "task_key": t.task_key,
                    "agent_id": chosen.agent_id,
                    "suitability_score": chosen.score.suitability_score,
                    "matcher_backend": assignment_resp.matcher_backend,
                },
            )
        )

    record_audit_event(
        db,
        actor_id=coordinator_agent_id,
        event_type="workflow.scheduled",
        target_id=wf.id,
        reason="Coordinator scheduled workflow tasks via STAM optimal assignment",
        metadata={
            "assignments": {t.task_key: t.assigned_agent_id for t in tasks},
            "matcher_backend": assignment_resp.matcher_backend,
        },
        commit=False,
    )
    db.commit()
    return get_workflow_detail(db, wf.id), emitted


def accept_task(
    db: Session,
    workflow_id: str,
    task_key: str,
    *,
    agent_id: str,
) -> tuple[WorkflowDetailResponse, list[ExecutionEvent]]:
    wf = get_workflow_or_404(db, workflow_id)
    if wf.cancel_requested or wf.status == "cancelled":
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="workflow.late_accept_rejected",
            target_id=wf.id,
            reason=f"Rejected acceptance for '{task_key}' on cancelled workflow",
        )
        raise ConflictError("Workflow has been cancelled")

    task = _get_task_by_key_or_404(db, wf.id, task_key)
    if task.assigned_agent_id != agent_id:
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="auth.unauthorized_task_accept",
            target_id=task.id,
            reason=f"Agent '{agent_id}' is not assigned to task '{task_key}'",
        )
        raise ForbiddenError("Only the STAM-assigned agent may accept this task")

    if task.status != "assigned":
        raise ConflictError(f"Task '{task_key}' in status '{task.status}' cannot be accepted")

    now = _utc_now()
    task.status = "accepted"
    task.accepted_at = now
    task.started_at = now
    if wf.status == "scheduled":
        wf.status = "running"

    ev = _emit_event(
        db,
        workflow_id=wf.id,
        task_id=task.id,
        event_type="task.accepted",
        actor_id=agent_id,
        message=f"Agent '{agent_id}' accepted task '{task_key}'.",
        metadata={"task_key": task_key},
    )
    record_audit_event(
        db,
        actor_id=agent_id,
        event_type="task.accepted",
        target_id=task.id,
        reason=f"Assigned agent accepted task '{task_key}'",
        commit=False,
    )
    db.commit()
    return get_workflow_detail(db, wf.id), [ev]


def submit_task_result(
    db: Session,
    workflow_id: str,
    task_key: str,
    *,
    agent_id: str,
    submission: TaskResultSubmissionPayload,
) -> tuple[WorkflowDetailResponse, list[ExecutionEvent]]:
    wf = get_workflow_or_404(db, workflow_id)
    if wf.cancel_requested or wf.status == "cancelled":
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="workflow.late_result_rejected",
            target_id=wf.id,
            reason=f"Rejected late result for '{task_key}' on cancelled workflow",
        )
        raise ConflictError("Workflow has been cancelled; late results are rejected")

    task = _get_task_by_key_or_404(db, wf.id, task_key)
    if task.assigned_agent_id != agent_id:
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="auth.unauthorized_task_result",
            target_id=task.id,
            reason=f"Agent '{agent_id}' is not assigned to task '{task_key}'",
        )
        raise ForbiddenError("Only the STAM-assigned agent may submit results for this task")

    if submission.attempt is not None and submission.attempt != task.attempt:
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="task.stale_result_rejected",
            target_id=task.id,
            reason=(
                f"Rejected stale result for attempt {submission.attempt}; "
                f"current attempt is {task.attempt}"
            ),
            metadata={"submitted_attempt": submission.attempt, "current_attempt": task.attempt},
        )
        raise ConflictError(
            f"Stale attempt {submission.attempt} rejected; current attempt is {task.attempt}"
        )

    if task.status in {"completed", "failed", "cancelled", "timed_out"}:
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="task.duplicate_result_rejected",
            target_id=task.id,
            reason=f"Rejected duplicate/terminal result for task in status '{task.status}'",
        )
        raise ConflictError(f"Task '{task_key}' is already in terminal status '{task.status}'")

    # Enforce DAG dependencies completed before accepting downstream results
    deps: list[str] = json.loads(task.depends_on_json or "[]")
    if deps:
        all_tasks = {t.task_key: t for t in _get_workflow_tasks(db, wf.id)}
        incomplete = [d for d in deps if all_tasks[d].status != "completed"]
        if incomplete:
            raise ConflictError(
                f"Cannot submit result for '{task_key}' before dependencies complete: {', '.join(incomplete)}"
            )

    now = _utc_now()
    result_row = TaskResult(
        id=f"res_{uuid.uuid4().hex[:16]}",
        task_id=task.id,
        attempt=task.attempt,
        workflow_id=wf.id,
        agent_id=agent_id,
        status=submission.status,
        execution_mode=submission.execution_mode,
        output_json=json.dumps(submission.output),
        submitted_at=now,
    )
    db.add(result_row)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        record_audit_event(
            db,
            actor_id=agent_id,
            event_type="task.duplicate_result_rejected",
            target_id=task.id,
            reason="Duplicate result blocked by unique constraint on task_results(task_id, attempt)",
        )
        raise ConflictError(f"Result already submitted for task '{task_key}' attempt {task.attempt}") from exc

    # Release workload allocated to this task EXACTLY ONCE.
    if task.workload_delta > 0.0:
        _adjust_agent_workload(db, agent_id, -task.workload_delta)
        task.workload_delta = 0.0

    task.status = submission.status
    task.completed_at = now
    task.error_message = submission.error_message

    # Independently verify output, issue TaskOutcomeReceipt, and update Beta-Bayesian
    # trust transactionally & idempotently in the same DB transaction.
    receipt = issue_receipt_and_update_trust(
        db,
        workflow_id=wf.id,
        task_id=task.id,
        attempt=task.attempt,
        agent_id=agent_id,
        result_id=result_row.id,
        role_name=task.role_name,
        task_key=task.task_key,
        trusted_context=json.loads(wf.context_json or "{}"),
        submitted_output=submission.output,
        submission_status=submission.status,
    )

    if receipt.verification_status == "verified_success" and task.recovery_status == "reassigned":
        task.recovery_status = "recovered"
    elif receipt.verification_status == "attributable_failure":
        task.status = "failed"
        task.error_message = receipt.verdict_summary

    emitted: list[ExecutionEvent] = []
    emitted.append(
        _emit_event(
            db,
            workflow_id=wf.id,
            task_id=task.id,
            event_type=f"task.{submission.status}",
            actor_id=agent_id,
            message=(
                f"Task '{task_key}' {submission.status} by '{agent_id}' "
                f"(verification={receipt.verification_status}, receipt={receipt.id})."
            ),
            metadata={
                "task_key": task_key,
                "execution_mode": submission.execution_mode,
                "receipt_id": receipt.id,
                "verification_status": receipt.verification_status,
                "result_hash": receipt.result_hash,
            },
        )
    )
    record_audit_event(
        db,
        actor_id=agent_id,
        event_type=f"task.result_{submission.status}",
        target_id=task.id,
        reason=f"Assigned agent submitted {submission.status} result for '{task_key}'",
        metadata={"execution_mode": submission.execution_mode},
        commit=False,
    )

    # Check overall workflow completion / failure
    refreshed_tasks = _get_workflow_tasks(db, wf.id)
    if task.status == "failed":
        wf.status = "failed"
        wf.completed_at = now
        emitted.append(
            _emit_event(
                db,
                workflow_id=wf.id,
                event_type="workflow.failed",
                actor_id=agent_id,
                message=f"Workflow paused/failed because task '{task_key}' failed verification ({receipt.verification_status}).",
            )
        )
    elif all(t.status == "completed" for t in refreshed_tasks):
        wf.status = "completed"
        wf.completed_at = now
        emitted.append(
            _emit_event(
                db,
                workflow_id=wf.id,
                event_type="workflow.completed",
                actor_id="orchestrator",
                message=f"All {len(refreshed_tasks)} task(s) completed successfully.",
            )
        )
    elif wf.status == "scheduled":
        wf.status = "running"

    db.commit()
    return get_workflow_detail(db, wf.id), emitted


def cancel_workflow(
    db: Session,
    owner: OwnerAccount,
    workflow_id: str,
    *,
    reason: str,
) -> tuple[WorkflowDetailResponse, list[ExecutionEvent]]:
    """Authenticated human cancellation: stops scheduling and rejects late results."""
    wf = get_workflow_or_404(db, workflow_id)
    if wf.owner_id != owner.id:
        record_audit_event(
            db,
            actor_id=owner.id,
            event_type="auth.forbidden_owner",
            target_id=wf.id,
            reason="Owner attempted to cancel workflow owned by another owner",
        )
        raise ForbiddenError("Only the workflow owner may cancel this workflow")

    if wf.status in {"completed", "cancelled"}:
        raise ConflictError(f"Workflow in status '{wf.status}' cannot be cancelled")

    now = _utc_now()
    wf.cancel_requested = True
    wf.status = "cancelled"
    wf.completed_at = now

    tasks = _get_workflow_tasks(db, wf.id)
    cancelled_keys: list[str] = []
    for t in tasks:
        if t.status in {"pending", "assigned", "accepted", "running"}:
            _adjust_agent_workload(db, t.assigned_agent_id, -t.workload_delta)
            t.workload_delta = 0.0
            t.status = "cancelled"
            t.completed_at = now
            cancelled_keys.append(t.task_key)

    ev = _emit_event(
        db,
        workflow_id=wf.id,
        event_type="workflow.cancelled",
        actor_id=owner.id,
        message=f"Workflow cancelled by owner '{owner.name}': {reason}",
        metadata={"cancelled_tasks": cancelled_keys},
    )
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="workflow.cancelled",
        target_id=wf.id,
        reason=reason,
        metadata={"cancelled_tasks": cancelled_keys},
        commit=False,
    )
    db.commit()
    return get_workflow_detail(db, wf.id), [ev]


def get_workflow_detail(db: Session, workflow_id: str) -> WorkflowDetailResponse:
    wf = get_workflow_or_404(db, workflow_id)
    tasks = _get_workflow_tasks(db, wf.id)
    task_key_by_id = {t.id: t.task_key for t in tasks}
    levels = topological_levels(_build_dag_nodes(tasks)) if tasks else []

    results = list(
        db.scalars(
            select(TaskResult)
            .where(TaskResult.workflow_id == wf.id)
            .order_by(TaskResult.submitted_at.asc())
        ).all()
    )
    events = list(
        db.scalars(
            select(ExecutionEvent)
            .where(ExecutionEvent.workflow_id == wf.id)
            .order_by(ExecutionEvent.created_at.asc())
        ).all()
    )

    completed_count = sum(1 for t in tasks if t.status == "completed")
    progress = round((completed_count / len(tasks)) * 100.0, 2) if tasks else 0.0

    return WorkflowDetailResponse(
        id=wf.id,
        task_ref=wf.task_ref,
        title=wf.title,
        description=wf.description,
        owner_id=wf.owner_id,
        coordinator_agent_id=wf.coordinator_agent_id,
        status=wf.status,
        cancel_requested=wf.cancel_requested,
        timeout_seconds=wf.timeout_seconds,
        progress_percent=progress,
        dag_levels=levels,
        context=json.loads(wf.context_json or "{}"),
        tasks=[
            WorkflowTaskResponse(
                id=t.id,
                task_key=t.task_key,
                role_name=t.role_name,
                description=t.description,
                required_capabilities=json.loads(t.required_capabilities_json or "[]"),
                required_permissions=json.loads(t.required_permissions_json or "[]"),
                depends_on=json.loads(t.depends_on_json or "[]"),
                status=t.status,
                assigned_agent_id=t.assigned_agent_id,
                assignment_score=t.assignment_score,
                attempt=t.attempt,
                max_attempts=t.max_attempts,
                failed_agent_ids=json.loads(t.failed_agent_ids_json or "[]"),
                recovery_status=t.recovery_status,
                timeout_seconds=t.timeout_seconds,
                input_payload=json.loads(t.input_payload_json or "{}"),
                error_message=t.error_message,
                accepted_at=t.accepted_at,
                started_at=t.started_at,
                completed_at=t.completed_at,
            )
            for t in tasks
        ],
        results=[
            TaskResultResponse(
                id=r.id,
                task_id=r.task_id,
                task_key=task_key_by_id.get(r.task_id, r.task_id),
                attempt=r.attempt,
                agent_id=r.agent_id,
                status=r.status,
                execution_mode=r.execution_mode,
                output=json.loads(r.output_json or "{}"),
                submitted_at=r.submitted_at,
            )
            for r in results
        ],
        events=[
            ExecutionEventResponse(
                id=e.id,
                workflow_id=e.workflow_id,
                task_id=e.task_id,
                event_type=e.event_type,
                actor_id=e.actor_id,
                message=e.message,
                metadata=json.loads(e.metadata_json or "{}"),
                created_at=e.created_at,
            )
            for e in events
        ],
        created_at=wf.created_at,
        started_at=wf.started_at,
        completed_at=wf.completed_at,
    )


def list_workflows(db: Session, *, owner_id: str | None = None) -> list[WorkflowDetailResponse]:
    stmt = select(Workflow)
    if owner_id is not None:
        stmt = stmt.where(Workflow.owner_id == owner_id)
    workflows = list(db.scalars(stmt.order_by(Workflow.created_at.desc())).all())
    return [get_workflow_detail(db, wf.id) for wf in workflows]
