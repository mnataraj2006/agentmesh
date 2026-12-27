"""Minimal authenticated demo-runner and STAM explorer endpoints for the Phase 7 console.

Security invariant: Every endpoint requires an authenticated owner (X-Owner-API-Key)
and executes the REAL backend engines (Ed25519 signing, STAM, DAG orchestration,
Decimal verification, Beta-Bayesian trust). Zero mocked results or fabricated metrics.
"""

import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.clients.agent_client import AgentKeypair
from app.cli.phase4_demo import scenario_payload
from app.cli.stam_benchmark import run_benchmark
from app.core.database import get_db
from app.modules.discovery.schemas import TaskDiscoveryRequest
from app.modules.discovery.service import assign_team, discover_candidates
from app.modules.orchestration.adapter import ReasoningAdapter
from app.modules.orchestration.invoice_domain import (
    normalize_invoices_and_pos,
    reconcile_documents,
    verify_and_report,
)
from app.modules.orchestration.schemas import (
    TaskResultSubmissionPayload,
    WorkflowCreateRequest,
    WorkflowTaskCreate,
)
from app.modules.orchestration.service import (
    accept_task,
    create_workflow,
    get_workflow_detail,
    schedule_workflow_via_stam,
    submit_task_result,
)
from app.modules.registry.schemas import AgentCreateRequest
from app.modules.registry.service import register_agent
from app.modules.security.owners import OwnerAccount, get_authenticated_owner

router = APIRouter(prefix="/demo", tags=["demo"])


class DemoInvoiceWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario: Literal["discrepancy", "clean"] = "discrepancy"
    title: str | None = Field(default=None, max_length=200)
    custom_payload: dict[str, Any] | None = None


class StamBenchmarkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trials: int = Field(default=50, ge=5, le=200)
    agents: int = Field(default=20, ge=4, le=60)
    roles: int = Field(default=4, ge=2, le=8)
    seed: int = Field(default=42, ge=0, le=999999)


@router.post("/invoice-workflow", status_code=status.HTTP_201_CREATED)
def post_run_invoice_workflow_demo(
    req: DemoInvoiceWorkflowRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run a genuine 3-agent signed invoice reconciliation workflow owned by the caller."""
    tag = uuid.uuid4().hex[:6]
    raw_input = req.custom_payload or scenario_payload(req.scenario)
    adapter = ReasoningAdapter()

    # Create isolated per-run capability tags so the demo always exercises 3 fresh
    # owner-scoped workers cleanly without mutating unrelated agents.
    norm_cap = f"invoice_normalization_{tag}"
    recon_cap = f"invoice_reconciliation_{tag}"
    verif_cap = f"independent_verification_{tag}"

    coord = register_agent(
        db,
        owner,
        AgentCreateRequest(
            name=f"ui-coord-{tag}",
            role="Coordinator",
            capabilities=["workflow_coordination"],
            permissions=["task.discover", "task.assign"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    register_agent(
        db,
        owner,
        AgentCreateRequest(
            name=f"ui-normalizer-{tag}",
            role="Normalizer",
            capabilities=["invoice_normalization", norm_cap],
            permissions=["task.accept", "task.submit"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    register_agent(
        db,
        owner,
        AgentCreateRequest(
            name=f"ui-reconciler-{tag}",
            role="Reconciler",
            capabilities=["invoice_reconciliation", recon_cap],
            permissions=["task.accept", "task.submit"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )
    register_agent(
        db,
        owner,
        AgentCreateRequest(
            name=f"ui-verifier-{tag}",
            role="Verifier",
            capabilities=["independent_verification", verif_cap],
            permissions=["task.accept", "task.verify"],
            public_key_pem=AgentKeypair.generate().public_key_pem,
        ),
    )

    detail, _ = create_workflow(
        db,
        owner,
        WorkflowCreateRequest(
            task_ref=f"ui-recon-{tag}",
            title=req.title or f"Invoice Reconciliation ({req.scenario})",
            context=raw_input,
            tasks=[
                WorkflowTaskCreate(
                    task_key="normalize",
                    role_name="normalization",
                    required_capabilities=[norm_cap],
                    required_permissions=["task.accept", "task.submit"],
                    depends_on=[],
                    input_payload=raw_input,
                ),
                WorkflowTaskCreate(
                    task_key="reconcile",
                    role_name="reconciliation",
                    required_capabilities=[recon_cap],
                    required_permissions=["task.accept", "task.submit"],
                    depends_on=["normalize"],
                ),
                WorkflowTaskCreate(
                    task_key="verify",
                    role_name="verification",
                    required_capabilities=[verif_cap],
                    required_permissions=["task.accept", "task.verify"],
                    depends_on=["reconcile"],
                ),
            ],
        ),
    )
    scheduled, _ = schedule_workflow_via_stam(db, detail.id, coordinator_agent_id=coord.id)
    tasks_by_key = {t.task_key: t for t in scheduled.tasks}
    outputs: dict[str, dict[str, Any]] = {}
    exec_mode = "deterministic_offline"

    for wave in scheduled.dag_levels:
        for key in wave:
            task = tasks_by_key[key]
            agent_id = task.assigned_agent_id
            assert agent_id is not None
            accept_task(db, detail.id, key, agent_id=agent_id)
            if key == "normalize":
                res = adapter.execute_tool(
                    tool_name="normalize_invoices_and_pos",
                    tool_fn=lambda: normalize_invoices_and_pos(raw_input),
                )
            elif key == "reconcile":
                res = adapter.execute_tool(
                    tool_name="reconcile_documents",
                    tool_fn=lambda: reconcile_documents(outputs["normalize"]),
                )
            else:
                res = adapter.execute_tool(
                    tool_name="verify_and_report",
                    tool_fn=lambda: verify_and_report(raw_input, outputs["reconcile"]),
                )
            exec_mode = res.execution_mode
            outputs[key] = res.output
            submit_task_result(
                db,
                detail.id,
                key,
                agent_id=agent_id,
                submission=TaskResultSubmissionPayload(
                    status="completed",
                    execution_mode=res.execution_mode,
                    attempt=task.attempt,
                    output=res.output,
                ),
            )

    final_detail = get_workflow_detail(db, detail.id)
    return {
        "workflow_id": final_detail.id,
        "status": final_detail.status,
        "execution_mode": exec_mode,
        "verification_report": outputs["verify"],
        "workflow": final_detail.model_dump(mode="json"),
    }


@router.post("/stam-benchmark")
def post_run_stam_benchmark(
    req: StamBenchmarkRequest,
    _owner: OwnerAccount = Depends(get_authenticated_owner),
) -> dict[str, Any]:
    """Run the real STAM Hungarian vs Greedy benchmark."""
    return run_benchmark(
        trials=req.trials,
        num_agents=req.agents,
        num_roles=req.roles,
        seed=req.seed,
    )


@router.post("/stam-preview")
def post_stam_preview(
    req: TaskDiscoveryRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run live STAM discovery and optimal assignment on the current registry."""
    disc = discover_candidates(db, req, requester_agent_id=owner.id)
    assign = assign_team(db, req, requester_agent_id=owner.id)
    return {
        "discovery": disc.model_dump(mode="json"),
        "assignment": assign.model_dump(mode="json"),
    }
