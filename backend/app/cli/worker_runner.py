"""Independent external worker runner communicating strictly via signed HTTP APIs.

Security invariants:
- NEVER imports SQLAlchemy or touches the database directly.
- Generates and loads Ed25519 private keys STRICTLY client-side inside .agent_keys/.
- Uses a reusable multi-candidate agent pool with NO unique per-run capability tags,
  so STAM genuinely chooses between multiple eligible candidates per role.
- Executes workflow steps asynchronously with configurable delay so operators can
  observe live WebSocket progress and trigger emergency cancellation mid-flight.

Usage (from backend/):
  python -m app.cli.worker_runner seed-registry --owner-key <KEY>
  AGENTMESH_WORKER_OWNER_KEY=<KEY> python -m app.cli.worker_runner execute-workflow --workflow-id <ID>
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx

from app.clients.agent_client import AgentKeypair
from app.modules.orchestration.adapter import ReasoningAdapter
from app.modules.orchestration.invoice_domain import (
    normalize_invoices_and_pos,
    reconcile_documents,
    verify_and_report,
)

DEFAULT_API_URL = "http://127.0.0.1:8000"
KEYS_DIR = Path(
    os.environ.get("AGENTMESH_KEYS_DIR")
    or (Path(__file__).resolve().parents[3] / ".agent_keys")
)
MANIFEST_PATH = KEYS_DIR / "reusable_registry.json"

# Reusable multi-candidate pool: 2 eligible workers per role + 1 coordinator.
REUSABLE_POOL: tuple[dict[str, Any], ...] = (
    {
        "name": "mesh-coordinator",
        "role": "Coordinator",
        "capabilities": ["workflow_coordination", "task_routing"],
        "permissions": ["task.discover", "task.assign"],
    },
    {
        "name": "norm-worker-a",
        "role": "Normalizer",
        "capabilities": ["invoice_normalization", "currency_parsing"],
        "permissions": ["task.accept", "task.submit"],
    },
    {
        "name": "norm-worker-b",
        "role": "Normalizer",
        "capabilities": ["invoice_normalization", "currency_parsing"],
        "permissions": ["task.accept", "task.submit"],
    },
    {
        "name": "recon-worker-a",
        "role": "Reconciler",
        "capabilities": ["invoice_reconciliation", "po_matching"],
        "permissions": ["task.accept", "task.submit"],
    },
    {
        "name": "recon-worker-b",
        "role": "Reconciler",
        "capabilities": ["invoice_reconciliation", "po_matching"],
        "permissions": ["task.accept", "task.submit"],
    },
    {
        "name": "verify-worker-a",
        "role": "Verifier",
        "capabilities": ["independent_verification", "audit_reporting"],
        "permissions": ["task.accept", "task.verify"],
    },
    {
        "name": "verify-worker-b",
        "role": "Verifier",
        "capabilities": ["independent_verification", "audit_reporting"],
        "permissions": ["task.accept", "task.verify"],
    },
)


def _load_keypair(agent_id: str) -> AgentKeypair:
    path = KEYS_DIR / f"{agent_id}.pem"
    if not path.exists():
        raise FileNotFoundError(
            f"Client-side Ed25519 private key missing for agent '{agent_id}' at {path}"
        )
    return AgentKeypair.load_private_key(path)


def seed_registry(api_url: str, owner_key: str) -> dict[str, Any]:
    """Ensure the reusable multi-candidate pool exists on the server with client-side keys."""
    KEYS_DIR.mkdir(parents=True, exist_ok=True)
    headers = {"X-Owner-API-Key": owner_key}
    manifest: dict[str, str] = {}
    if MANIFEST_PATH.exists():
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    results: list[dict[str, Any]] = []
    with httpx.Client(base_url=api_url, timeout=15.0, trust_env=False) as client:
        existing_resp = client.get("/api/v1/agents")
        existing_resp.raise_for_status()
        existing_by_name = {a["name"]: a for a in existing_resp.json()}

        for spec in REUSABLE_POOL:
            name = spec["name"]
            if name in existing_by_name:
                agent = existing_by_name[name]
                agent_id = agent["id"]
                if (KEYS_DIR / f"{agent_id}.pem").exists():
                    manifest[name] = agent_id
                    results.append({"name": name, "agent_id": agent_id, "status": "reused"})
                    continue

            kp = AgentKeypair.generate()
            resp = client.post(
                "/api/v1/agents",
                json={
                    "name": name,
                    "role": spec["role"],
                    "capabilities": spec["capabilities"],
                    "permissions": spec["permissions"],
                    "public_key_pem": kp.public_key_pem,
                },
                headers=headers,
            )
            if resp.status_code == 409:
                # Already exists; if key missing, skip overwriting key silently.
                results.append({"name": name, "status": "exists_missing_local_key"})
                continue
            resp.raise_for_status()
            agent_id = resp.json()["id"]
            kp.save_private_key(KEYS_DIR / f"{agent_id}.pem")
            manifest[name] = agent_id
            results.append({"name": name, "agent_id": agent_id, "status": "created"})

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return {"coordinator_id": manifest.get("mesh-coordinator"), "agents": results}


def execute_workflow_via_signed_http(
    *,
    api_url: str,
    owner_key: str,
    workflow_id: str,
    step_delay_seconds: float = 0.8,
) -> dict[str, Any]:
    """Drive a workflow end-to-end as independent signed HTTP workers."""
    if not MANIFEST_PATH.exists():
        raise RuntimeError(
            "Reusable registry manifest not found. Run 'worker_runner seed-registry' first."
        )
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    coord_id = manifest.get("mesh-coordinator")
    if not coord_id:
        raise RuntimeError("Coordinator missing from reusable registry manifest.")

    coord_kp = _load_keypair(coord_id)
    adapter = ReasoningAdapter()
    headers = {"X-Owner-API-Key": owner_key}

    with httpx.Client(base_url=api_url, timeout=20.0, trust_env=False) as client:
        wf_resp = client.get(f"/api/v1/workflows/{workflow_id}", headers=headers)
        wf_resp.raise_for_status()
        wf = wf_resp.json()

        # 1. Coordinator triggers STAM discovery & assignment via signed HTTP envelope.
        if wf["status"] == "created":
            sched_env = coord_kp.build_signed_envelope(
                sender_id=coord_id,
                action="task.assign",
                task_ref=wf["task_ref"],
                payload={"workflow_id": workflow_id},
            )
            sched_resp = client.post(
                f"/api/v1/workflows/{workflow_id}/schedule",
                json=sched_env,
            )
            if sched_resp.status_code == 409:
                return {"workflow_id": workflow_id, "status": "aborted", "reason": sched_resp.text}
            sched_resp.raise_for_status()
            wf = sched_resp.json()

        raw_input = wf["context"]
        tasks_by_key = {t["task_key"]: t for t in wf["tasks"]}
        outputs: dict[str, dict[str, Any]] = {}

        # 2. Execute each DAG wave using the STAM-assigned worker's client-side private key.
        for wave in wf["dag_levels"]:
            for task_key in wave:
                if step_delay_seconds > 0:
                    time.sleep(step_delay_seconds)

                # Re-check workflow state before accepting
                live_wf = client.get(f"/api/v1/workflows/{workflow_id}", headers=headers).json()
                if live_wf["cancel_requested"] or live_wf["status"] == "cancelled":
                    return {"workflow_id": workflow_id, "status": "cancelled", "stopped_before": task_key}

                task = next(t for t in live_wf["tasks"] if t["task_key"] == task_key)
                agent_id = task["assigned_agent_id"]
                if not agent_id:
                    return {"workflow_id": workflow_id, "status": "unassigned", "task_key": task_key}

                wkp = _load_keypair(agent_id)

                acc_env = wkp.build_signed_envelope(
                    sender_id=agent_id,
                    action="task.accept",
                    task_ref=wf["task_ref"],
                    payload={"task_key": task_key},
                )
                acc_resp = client.post(
                    f"/api/v1/workflows/{workflow_id}/tasks/{task_key}/accept",
                    json=acc_env,
                )
                if acc_resp.status_code == 409:
                    return {"workflow_id": workflow_id, "status": "cancelled_during_accept", "task_key": task_key}
                acc_resp.raise_for_status()

                if step_delay_seconds > 0:
                    time.sleep(step_delay_seconds)

                if task_key == "normalize":
                    res = adapter.execute_tool(
                        tool_name="normalize_invoices_and_pos",
                        goal="Select the exact approved tool to normalize invoices and purchase orders.",
                        tool_fn=lambda: normalize_invoices_and_pos(raw_input),
                    )
                    submit_action = "task.submit"
                elif task_key == "reconcile":
                    res = adapter.execute_tool(
                        tool_name="reconcile_documents",
                        goal="Select the exact approved tool to reconcile normalized invoices against POs.",
                        tool_fn=lambda: reconcile_documents(outputs["normalize"]),
                    )
                    submit_action = "task.submit"
                else:
                    res = adapter.execute_tool(
                        tool_name="verify_and_report",
                        goal="Select the exact approved tool to independently verify reconciliation totals.",
                        tool_fn=lambda: verify_and_report(raw_input, outputs["reconcile"]),
                    )
                    submit_action = "task.verify"

                outputs[task_key] = res.output
                submitted_output = {
                    **res.output,
                    "_execution_provenance": {
                        "execution_mode": res.execution_mode,
                        "llm_call_succeeded": res.llm_call_succeeded,
                        "provider": res.provider,
                        "model": res.model,
                        "selected_tool": res.selected_tool,
                        "rationale": res.rationale,
                        "latency_ms": res.latency_ms,
                        "note": res.note,
                    },
                }
                sub_env = wkp.build_signed_envelope(
                    sender_id=agent_id,
                    action=submit_action,
                    task_ref=wf["task_ref"],
                    payload={
                        "status": "completed",
                        "execution_mode": res.execution_mode,
                        "attempt": task["attempt"],
                        "output": submitted_output,
                    },
                )
                sub_resp = client.post(
                    f"/api/v1/workflows/{workflow_id}/tasks/{task_key}/result",
                    json=sub_env,
                )
                if sub_resp.status_code == 409:
                    return {
                        "workflow_id": workflow_id,
                        "status": "late_result_rejected",
                        "task_key": task_key,
                    }
                sub_resp.raise_for_status()

        final_wf = client.get(f"/api/v1/workflows/{workflow_id}", headers=headers).json()
        return {
            "workflow_id": final_wf["id"],
            "status": final_wf["status"],
            "progress_percent": final_wf["progress_percent"],
            "assignments": {t["task_key"]: t["assigned_agent_id"] for t in final_wf["tasks"]},
        }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="AgentMesh external signed worker runner")
    sub = parser.add_subparsers(dest="command", required=True)

    p_seed = sub.add_parser("seed-registry", help="Provision reusable multi-candidate agent pool")
    p_seed.add_argument("--api-url", default=DEFAULT_API_URL)
    p_seed.add_argument("--owner-key", default=None)

    p_exec = sub.add_parser("execute-workflow", help="Execute workflow via signed HTTP requests")
    p_exec.add_argument("--workflow-id", required=True)
    p_exec.add_argument("--api-url", default=DEFAULT_API_URL)
    p_exec.add_argument("--owner-key", default=None)
    p_exec.add_argument("--step-delay", type=float, default=0.8)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    owner_key = args.owner_key or os.environ.get("AGENTMESH_WORKER_OWNER_KEY", "").strip()
    if not owner_key:
        print("Error: owner key required via --owner-key or AGENTMESH_WORKER_OWNER_KEY", file=sys.stderr)
        return 1

    if args.command == "seed-registry":
        print(json.dumps(seed_registry(args.api_url, owner_key), indent=2))
        return 0

    result = execute_workflow_via_signed_http(
        api_url=args.api_url,
        owner_key=owner_key,
        workflow_id=args.workflow_id,
        step_delay_seconds=args.step_delay,
    )
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
