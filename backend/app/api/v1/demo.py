"""Hardened demo-runner endpoints launching external signed worker subprocesses.

Security invariants:
- ZERO Ed25519 private keys are generated or held inside the API server process.
- ZERO direct unsigned accept_task / submit_task_result calls happen here.
- Uses REUSABLE capability tags so STAM genuinely selects between multiple eligible
  candidates using capability relevance, Beta-Bayesian trust, availability, and workload.
- Launches worker_runner.py asynchronously (202 Accepted) so operators can watch
  live progress over single-use WebSocket tickets and cancel running workflows.
"""

import os
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.cli.phase4_demo import scenario_payload
from app.cli.stam_benchmark import run_benchmark
from app.core.database import get_db
from app.modules.discovery.schemas import TaskDiscoveryRequest
from app.modules.discovery.service import assign_team, discover_candidates
from app.modules.orchestration.schemas import WorkflowCreateRequest, WorkflowTaskCreate
from app.modules.orchestration.service import create_workflow
from app.modules.security.owners import OwnerAccount, get_authenticated_owner

router = APIRouter(prefix="/demo", tags=["demo"])

BACKEND_DIR = Path(__file__).resolve().parents[3]


class DemoInvoiceWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario: Literal["discrepancy", "clean"] = "discrepancy"
    title: str | None = Field(default=None, max_length=200)
    custom_payload: dict[str, Any] | None = None
    step_delay_seconds: float = Field(default=1.0, ge=0.0, le=10.0)


class StamBenchmarkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trials: int = Field(default=50, ge=5, le=200)
    agents: int = Field(default=20, ge=4, le=60)
    roles: int = Field(default=4, ge=2, le=8)
    seed: int = Field(default=42, ge=0, le=999999)


@router.post("/invoice-workflow", status_code=status.HTTP_202_ACCEPTED)
def post_run_invoice_workflow_demo(
    req: DemoInvoiceWorkflowRequest,
    request: Request,
    x_owner_api_key: str = Header(..., alias="X-Owner-API-Key"),
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Persist a reusable-capability workflow DAG and spawn external signed workers asynchronously."""
    tag = uuid.uuid4().hex[:6]
    raw_input = req.custom_payload or scenario_payload(req.scenario)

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
                    required_capabilities=["invoice_normalization", "currency_parsing"],
                    required_permissions=["task.accept", "task.submit"],
                    depends_on=[],
                    input_payload=raw_input,
                ),
                WorkflowTaskCreate(
                    task_key="reconcile",
                    role_name="reconciliation",
                    required_capabilities=["invoice_reconciliation", "po_matching"],
                    required_permissions=["task.accept", "task.submit"],
                    depends_on=["normalize"],
                ),
                WorkflowTaskCreate(
                    task_key="verify",
                    role_name="verification",
                    required_capabilities=["independent_verification", "audit_reporting"],
                    required_permissions=["task.accept", "task.verify"],
                    depends_on=["reconcile"],
                ),
            ],
        ),
    )

    api_base_url = str(request.base_url).rstrip("/")
    env = os.environ.copy()
    # Pass owner key via env var ONLY (never on CLI argv where process tools expose it).
    env["AGENTMESH_WORKER_OWNER_KEY"] = x_owner_api_key

    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "app.cli.worker_runner",
            "execute-workflow",
            "--workflow-id",
            detail.id,
            "--api-url",
            api_base_url,
            "--step-delay",
            str(req.step_delay_seconds),
        ],
        cwd=str(BACKEND_DIR),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    return {
        "workflow_id": detail.id,
        "status": detail.status,
        "execution_mode": "async_subprocess_signed_http",
        "worker_pid": proc.pid,
        "step_delay_seconds": req.step_delay_seconds,
        "workflow": detail.model_dump(mode="json"),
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
