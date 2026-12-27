"""Orchestration API endpoints and WebSocket event stream."""

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect, status
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError, ForbiddenError
from app.modules.identity.schemas import SignedMessageEnvelope
from app.modules.identity.service import verify_signed_message
from app.modules.orchestration.events import event_broker
from app.modules.orchestration.schemas import (
    TaskResultSubmissionPayload,
    WorkflowCancelRequest,
    WorkflowCreateRequest,
    WorkflowDetailResponse,
)
from app.modules.orchestration.service import (
    accept_task,
    cancel_workflow,
    create_workflow,
    event_to_dict,
    get_workflow_detail,
    list_workflows,
    schedule_workflow_via_stam,
    submit_task_result,
)
from app.modules.security.owners import OwnerAccount, get_authenticated_owner

router = APIRouter(prefix="/workflows", tags=["workflows"])


async def _broadcast_events(workflow_id: str, events: list) -> None:
    for ev in events:
        await event_broker.broadcast(workflow_id, event_to_dict(ev))


@router.post("", response_model=WorkflowDetailResponse, status_code=status.HTTP_201_CREATED)
async def post_create_workflow(
    req: WorkflowCreateRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> WorkflowDetailResponse:
    detail, events = create_workflow(db, owner, req)
    await _broadcast_events(detail.id, events)
    return detail


@router.get("", response_model=list[WorkflowDetailResponse])
def get_all_workflows(db: Session = Depends(get_db)) -> list[WorkflowDetailResponse]:
    return list_workflows(db)


@router.get("/{workflow_id}", response_model=WorkflowDetailResponse)
def get_workflow(workflow_id: str, db: Session = Depends(get_db)) -> WorkflowDetailResponse:
    return get_workflow_detail(db, workflow_id)


@router.post("/{workflow_id}/schedule", response_model=WorkflowDetailResponse)
async def post_schedule_workflow(
    workflow_id: str,
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> WorkflowDetailResponse:
    """Coordinator agent triggers STAM auto-discovery & assignment using a signed envelope."""
    verified = verify_signed_message(db, envelope)
    if verified.action not in {"task.assign", "task.request"}:
        raise ForbiddenError(f"Signed action '{verified.action}' is not authorized to schedule workflows")
    detail, events = schedule_workflow_via_stam(
        db,
        workflow_id,
        coordinator_agent_id=verified.sender_id,
    )
    await _broadcast_events(detail.id, events)
    return detail


@router.post("/{workflow_id}/tasks/{task_key}/accept", response_model=WorkflowDetailResponse)
async def post_accept_task(
    workflow_id: str,
    task_key: str,
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> WorkflowDetailResponse:
    verified = verify_signed_message(db, envelope)
    if verified.action != "task.accept":
        raise ForbiddenError(f"Signed action '{verified.action}' is not authorized to accept tasks")
    detail, events = accept_task(db, workflow_id, task_key, agent_id=verified.sender_id)
    await _broadcast_events(detail.id, events)
    return detail


@router.post("/{workflow_id}/tasks/{task_key}/result", response_model=WorkflowDetailResponse)
async def post_submit_task_result(
    workflow_id: str,
    task_key: str,
    envelope: SignedMessageEnvelope,
    db: Session = Depends(get_db),
) -> WorkflowDetailResponse:
    verified = verify_signed_message(db, envelope)
    if verified.action not in {"task.submit", "task.verify"}:
        raise ForbiddenError(f"Signed action '{verified.action}' is not authorized to submit results")
    try:
        submission = TaskResultSubmissionPayload.model_validate(envelope.payload)
    except ValidationError as exc:
        raise AppError(
            "Invalid task result payload",
            code="invalid_result_payload",
            details=exc.errors(),
        ) from exc

    detail, events = submit_task_result(
        db,
        workflow_id,
        task_key,
        agent_id=verified.sender_id,
        submission=submission,
    )
    await _broadcast_events(detail.id, events)
    return detail


@router.post("/{workflow_id}/cancel", response_model=WorkflowDetailResponse)
async def post_cancel_workflow(
    workflow_id: str,
    req: WorkflowCancelRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> WorkflowDetailResponse:
    """Authenticated human cancellation stopping further scheduling and rejecting late results."""
    detail, events = cancel_workflow(db, owner, workflow_id, reason=req.reason)
    await _broadcast_events(detail.id, events)
    return detail


@router.websocket("/{workflow_id}/ws")
async def workflow_events_ws(websocket: WebSocket, workflow_id: str) -> None:
    """Live WebSocket stream of ExecutionEvents for a workflow."""
    await event_broker.connect(workflow_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        await event_broker.disconnect(workflow_id, websocket)
