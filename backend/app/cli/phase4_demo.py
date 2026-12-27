"""Reproducible CLI demo for Phase 4 autonomous 3-agent invoice reconciliation.

Usage (from backend/, while API server is running):
  python -m app.cli.phase4_demo --scenario discrepancy
  python -m app.cli.phase4_demo --scenario clean
"""

import argparse
import json
import uuid
from pathlib import Path
from typing import Any

import httpx

from app.clients.agent_client import AgentKeypair
from app.core.database import SessionLocal
from app.modules.orchestration.adapter import ReasoningAdapter
from app.modules.orchestration.invoice_domain import (
    normalize_invoices_and_pos,
    reconcile_documents,
    verify_and_report,
)
from app.modules.security.owners import provision_owner

DEFAULT_API_URL = "http://127.0.0.1:8000"
DEFAULT_KEYS_DIR = Path(__file__).resolve().parents[3] / ".agent_keys"


def scenario_payload(name: str) -> dict[str, Any]:
    if name == "clean":
        return {
            "purchase_orders": [
                {
                    "po_number": "PO-1001",
                    "vendor": "Acme Supplies",
                    "currency": "USD",
                    "tax_rate": "0.10",
                    "line_items": [{"sku": "SKU-A", "qty": "2", "unit_price": "50.00"}],
                }
            ],
            "invoices": [
                {
                    "invoice_id": "INV-1001",
                    "po_number": "PO-1001",
                    "vendor": "Acme Supplies",
                    "currency": "USD",
                    "tax_rate": "0.10",
                    "line_items": [{"sku": "SKU-A", "qty": "2", "unit_price": "50.00"}],
                }
            ],
        }

    # Default 'discrepancy' scenario: 1 exact match + 1 unit-price overcharge + 1 missing PO
    return {
        "purchase_orders": [
            {
                "po_number": "PO-2001",
                "vendor": "Acme Supplies",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [
                    {"sku": "SKU-A", "qty": "5", "unit_price": "20.00"},
                ],
            },
            {
                "po_number": "PO-2002",
                "vendor": "Globex Tech",
                "currency": "USD",
                "tax_rate": "0.08",
                "line_items": [
                    {"sku": "SKU-B", "qty": "3", "unit_price": "100.00"},
                ],
            },
        ],
        "invoices": [
            {
                "invoice_id": "INV-2001",
                "po_number": "PO-2001",
                "vendor": "Acme Supplies",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [
                    {"sku": "SKU-A", "qty": "5", "unit_price": "20.00"},
                ],
            },
            {
                "invoice_id": "INV-2002",
                "po_number": "PO-2002",
                "vendor": "Globex Tech",
                "currency": "USD",
                "tax_rate": "0.08",
                "line_items": [
                    # Overcharged by $15.00/unit ($45.00 subtotal + $3.60 tax = $48.60 variance)
                    {"sku": "SKU-B", "qty": "3", "unit_price": "115.00"},
                ],
            },
            {
                "invoice_id": "INV-2003",
                "po_number": "PO-9999",
                "vendor": "Unknown Vendor",
                "currency": "USD",
                "tax_rate": "0.00",
                "line_items": [
                    {"sku": "SKU-X", "qty": "1", "unit_price": "25.00"},
                ],
            },
        ],
    }


def _register_agent(
    client: httpx.Client,
    headers: dict[str, str],
    *,
    name: str,
    role: str,
    capabilities: list[str],
    permissions: list[str],
) -> tuple[str, AgentKeypair]:
    kp = AgentKeypair.generate()
    resp = client.post(
        "/api/v1/agents",
        json={
            "name": name,
            "role": role,
            "capabilities": capabilities,
            "permissions": permissions,
            "public_key_pem": kp.public_key_pem,
        },
        headers=headers,
    )
    resp.raise_for_status()
    agent_id = resp.json()["id"]
    kp.save_private_key(DEFAULT_KEYS_DIR / f"{agent_id}.pem")
    return agent_id, kp


def run_demo(api_url: str, scenario: str, raw_override: dict[str, Any] | None = None) -> dict[str, Any]:
    run_tag = uuid.uuid4().hex[:6]
    db = SessionLocal()
    try:
        owner, raw_key = provision_owner(db, name=f"phase4-demo-{run_tag}")
    finally:
        db.close()

    headers = {"X-Owner-API-Key": raw_key}
    raw_input = raw_override or scenario_payload(scenario)
    adapter = ReasoningAdapter()

    with httpx.Client(base_url=api_url, timeout=15.0, trust_env=False) as client:
        coord_id, coord_kp = _register_agent(
            client, headers,
            name=f"coordinator-{run_tag}",
            role="Coordinator",
            capabilities=["workflow_coordination"],
            permissions=["task.discover", "task.assign"],
        )
        worker_registry: dict[str, AgentKeypair] = {}
        for label, role, caps, perms in (
            (f"normalizer-{run_tag}", "Normalizer", ["invoice_normalization", "currency_parsing"], ["task.accept", "task.submit"]),
            (f"reconciler-{run_tag}", "Reconciler", ["invoice_reconciliation", "po_matching"], ["task.accept", "task.submit"]),
            (f"verifier-{run_tag}", "Verifier", ["independent_verification", "audit_reporting"], ["task.accept", "task.verify"]),
        ):
            wid, wkp = _register_agent(
                client, headers, name=label, role=role, capabilities=caps, permissions=perms
            )
            worker_registry[wid] = wkp

        # Create persistent 3-task workflow DAG (no hardcoded worker agent IDs!)
        wf_resp = client.post(
            "/api/v1/workflows",
            json={
                "task_ref": f"inv-recon-{run_tag}",
                "title": f"Invoice Reconciliation ({scenario})",
                "context": raw_input,
                "tasks": [
                    {
                        "task_key": "normalize",
                        "role_name": "normalization",
                        "required_capabilities": ["invoice_normalization", "currency_parsing"],
                        "required_permissions": ["task.accept", "task.submit"],
                        "depends_on": [],
                        "input_payload": raw_input,
                    },
                    {
                        "task_key": "reconcile",
                        "role_name": "reconciliation",
                        "required_capabilities": ["invoice_reconciliation", "po_matching"],
                        "required_permissions": ["task.accept", "task.submit"],
                        "depends_on": ["normalize"],
                    },
                    {
                        "task_key": "verify",
                        "role_name": "verification",
                        "required_capabilities": ["independent_verification", "audit_reporting"],
                        "required_permissions": ["task.accept", "task.verify"],
                        "depends_on": ["reconcile"],
                    },
                ],
            },
            headers=headers,
        )
        wf_resp.raise_for_status()
        wf = wf_resp.json()
        wf_id = wf["id"]

        # Coordinator schedules via STAM auto-discovery (signed envelope)
        sched_env = coord_kp.build_signed_envelope(
            sender_id=coord_id,
            action="task.assign",
            task_ref=wf["task_ref"],
            payload={"workflow_id": wf_id},
        )
        sched_resp = client.post(f"/api/v1/workflows/{wf_id}/schedule", json=sched_env)
        sched_resp.raise_for_status()
        wf = sched_resp.json()

        # Execute each task wave using the STAM-assigned worker's own Ed25519 key
        results_by_key: dict[str, dict[str, Any]] = {}
        tasks_by_key = {t["task_key"]: t for t in wf["tasks"]}

        for wave in wf["dag_levels"]:
            for task_key in wave:
                task = tasks_by_key[task_key]
                agent_id = task["assigned_agent_id"]
                wkp = worker_registry.get(agent_id) or AgentKeypair.load_private_key(
                    DEFAULT_KEYS_DIR / f"{agent_id}.pem"
                )

                # Signed acceptance
                acc_env = wkp.build_signed_envelope(
                    sender_id=agent_id,
                    action="task.accept",
                    task_ref=wf["task_ref"],
                    payload={"task_key": task_key},
                )
                client.post(f"/api/v1/workflows/{wf_id}/tasks/{task_key}/accept", json=acc_env).raise_for_status()

                # Genuine Decimal tool computation via ReasoningAdapter
                if task_key == "normalize":
                    res = adapter.execute_tool(
                        tool_name="normalize_invoices_and_pos",
                        tool_fn=lambda: normalize_invoices_and_pos(raw_input),
                    )
                    submit_action = "task.submit"
                elif task_key == "reconcile":
                    res = adapter.execute_tool(
                        tool_name="reconcile_documents",
                        tool_fn=lambda: reconcile_documents(results_by_key["normalize"]),
                    )
                    submit_action = "task.submit"
                else:
                    res = adapter.execute_tool(
                        tool_name="verify_and_report",
                        tool_fn=lambda: verify_and_report(raw_input, results_by_key["reconcile"]),
                    )
                    submit_action = "task.verify"

                results_by_key[task_key] = res.output

                sub_env = wkp.build_signed_envelope(
                    sender_id=agent_id,
                    action=submit_action,
                    task_ref=wf["task_ref"],
                    payload={
                        "status": "completed",
                        "execution_mode": res.execution_mode,
                        "output": res.output,
                    },
                )
                client.post(f"/api/v1/workflows/{wf_id}/tasks/{task_key}/result", json=sub_env).raise_for_status()

        final_wf = client.get(f"/api/v1/workflows/{wf_id}", headers=headers).json()
        return {
            "workflow_id": final_wf["id"],
            "owner_id": owner.id,
            "scenario": scenario,
            "status": final_wf["status"],
            "progress_percent": final_wf["progress_percent"],
            "dag_levels": final_wf["dag_levels"],
            "assignments": {t["task_key"]: t["assigned_agent_id"] for t in final_wf["tasks"]},
            "verification_report": results_by_key["verify"],
            "execution_mode": adapter.execute_tool(tool_name="probe", tool_fn=lambda: {}).execution_mode,
            "event_count": len(final_wf["events"]),
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Phase 4 invoice reconciliation demo")
    parser.add_argument("--api-url", default=DEFAULT_API_URL)
    parser.add_argument("--scenario", choices=["discrepancy", "clean"], default="discrepancy")
    parser.add_argument("--invoices-json", default=None, help="Optional JSON file overriding scenario input")
    args = parser.parse_args()

    override = None
    if args.invoices_json:
        with open(args.invoices_json, "r", encoding="utf-8") as fh:
            override = json.load(fh)

    summary = run_demo(args.api_url, args.scenario, raw_override=override)
    print(json.dumps(summary, indent=2))
    return 0 if summary["status"] == "completed" and summary["verification_report"]["verified"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
