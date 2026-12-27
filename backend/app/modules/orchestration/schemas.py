"""Pydantic schemas for Phase 4 workflows, tasks, results, and events."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class WorkflowTaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_key: str = Field(..., min_length=1, max_length=80)
    role_name: str = Field(..., min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    required_capabilities: list[str] = Field(..., min_length=1)
    required_permissions: list[str] = Field(default_factory=list)
    depends_on: list[str] = Field(default_factory=list)
    timeout_seconds: float = Field(default=60.0, gt=0.0, le=3600.0)
    max_attempts: int = Field(default=3, ge=1, le=10)
    input_payload: dict[str, Any] = Field(default_factory=dict)


class WorkflowCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_ref: str = Field(..., min_length=2, max_length=120)
    title: str = Field(..., min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    timeout_seconds: float = Field(default=120.0, gt=0.0, le=7200.0)
    context: dict[str, Any] = Field(default_factory=dict)
    tasks: list[WorkflowTaskCreate] = Field(..., min_length=1, max_length=30)


class TaskResultSubmissionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str = Field(default="completed", pattern="^(completed|failed)$")
    execution_mode: str = Field(default="deterministic_offline", max_length=64)
    attempt: int | None = Field(default=None, ge=1)
    output: dict[str, Any] = Field(default_factory=dict)
    error_message: str | None = Field(default=None, max_length=1000)


class WorkflowCancelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(default="Cancelled by authenticated owner", max_length=500)


class WorkflowTaskResponse(BaseModel):
    id: str
    task_key: str
    role_name: str
    description: str | None
    required_capabilities: list[str]
    required_permissions: list[str]
    depends_on: list[str]
    status: str
    assigned_agent_id: str | None
    assignment_score: float | None
    attempt: int
    max_attempts: int
    failed_agent_ids: list[str]
    recovery_status: str
    timeout_seconds: float
    input_payload: dict[str, Any]
    error_message: str | None
    accepted_at: datetime | None
    started_at: datetime | None
    completed_at: datetime | None


class TaskResultResponse(BaseModel):
    id: str
    task_id: str
    task_key: str
    attempt: int
    agent_id: str
    status: str
    execution_mode: str
    output: dict[str, Any]
    submitted_at: datetime


class ExecutionEventResponse(BaseModel):
    id: str
    workflow_id: str
    task_id: str | None
    event_type: str
    actor_id: str
    message: str
    metadata: dict[str, Any]
    created_at: datetime


class WorkflowDetailResponse(BaseModel):
    id: str
    task_ref: str
    title: str
    description: str | None
    owner_id: str
    coordinator_agent_id: str | None
    status: str
    cancel_requested: bool
    timeout_seconds: float
    progress_percent: float
    dag_levels: list[list[str]]
    context: dict[str, Any]
    tasks: list[WorkflowTaskResponse]
    results: list[TaskResultResponse]
    events: list[ExecutionEventResponse]
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
