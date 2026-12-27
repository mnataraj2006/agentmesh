"""Integration tests for Phase 4: DAG orchestration, invoice reconciliation, and controls."""

import asyncio

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.clients.agent_client import AgentKeypair
from app.core.errors import AppError
from app.modules.orchestration.dag import DagNode, execute_dag_waves, topological_levels
from app.modules.orchestration.invoice_domain import (
    normalize_invoices_and_pos,
    reconcile_documents,
    verify_and_report,
)
from app.modules.security.owners import provision_owner


def _provision_owner(db: Session, name: str) -> dict[str, str]:
    _owner, raw = provision_owner(db, name=name)
    return {"X-Owner-API-Key": raw}


def _register_agent(
    client: TestClient,
    headers: dict[str, str],
    name: str,
    role: str,
    caps: list[str],
    perms: list[str],
) -> tuple[str, AgentKeypair]:
    kp = AgentKeypair.generate()
    resp = client.post(
        "/api/v1/agents",
        json={
            "name": name,
            "role": role,
            "capabilities": caps,
            "permissions": perms,
            "public_key_pem": kp.public_key_pem,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"], kp


def _sample_invoice_data(unit_price: str = "115.00") -> dict:
    return {
        "purchase_orders": [
            {
                "po_number": "PO-10",
                "vendor": "Globex",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "SKU-1", "qty": "2", "unit_price": "100.00"}],
            }
        ],
        "invoices": [
            {
                "invoice_id": "INV-10",
                "po_number": "PO-10",
                "vendor": "Globex",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "SKU-1", "qty": "2", "unit_price": unit_price}],
            }
        ],
    }


def _create_3_task_workflow(client: TestClient, headers: dict[str, str], task_ref: str, data: dict) -> dict:
    resp = client.post(
        "/api/v1/workflows",
        json={
            "task_ref": task_ref,
            "title": "Invoice Reconciliation",
            "context": data,
            "tasks": [
                {
                    "task_key": "normalize",
                    "role_name": "normalization",
                    "required_capabilities": ["invoice_normalization"],
                    "required_permissions": ["task.accept", "task.submit"],
                    "depends_on": [],
                    "input_payload": data,
                },
                {
                    "task_key": "reconcile",
                    "role_name": "reconciliation",
                    "required_capabilities": ["invoice_reconciliation"],
                    "required_permissions": ["task.accept", "task.submit"],
                    "depends_on": ["normalize"],
                },
                {
                    "task_key": "verify",
                    "role_name": "verification",
                    "required_capabilities": ["independent_verification"],
                    "required_permissions": ["task.accept", "task.verify"],
                    "depends_on": ["reconcile"],
                },
            ],
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_full_three_agent_invoice_reconciliation_and_changed_inputs(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "wf-owner-1")
    coord_id, coord_kp = _register_agent(client, headers, "coord-1", "Coordinator", ["coordination"], ["task.assign"])
    w1_id, w1_kp = _register_agent(client, headers, "norm-1", "Normalizer", ["invoice_normalization"], ["task.accept", "task.submit"])
    w2_id, w2_kp = _register_agent(client, headers, "recon-1", "Reconciler", ["invoice_reconciliation"], ["task.accept", "task.submit"])
    w3_id, w3_kp = _register_agent(client, headers, "verif-1", "Verifier", ["independent_verification"], ["task.accept", "task.verify"])
    worker_kps = {w1_id: w1_kp, w2_id: w2_kp, w3_id: w3_kp}

    # Run with discrepancy (unit_price 115.00 vs PO 100.00 -> $33.00 variance incl 10% tax)
    data = _sample_invoice_data(unit_price="115.00")
    wf = _create_3_task_workflow(client, headers, "wf-recon-1", data)
    wf_id = wf["id"]
    assert wf["dag_levels"] == [["normalize"], ["reconcile"], ["verify"]]

    # Schedule via STAM auto-discovery
    sched_env = coord_kp.build_signed_envelope(
        sender_id=coord_id, action="task.assign", task_ref=wf["task_ref"], payload={"wf": wf_id}
    )
    sched = client.post(f"/api/v1/workflows/{wf_id}/schedule", json=sched_env)
    assert sched.status_code == 200, sched.text
    wf = sched.json()
    tasks = {t["task_key"]: t for t in wf["tasks"]}

    # All 3 distinct agents automatically discovered and assigned
    assert len({t["assigned_agent_id"] for t in tasks.values()}) == 3

    # Dependency ordering: cannot submit reconcile before normalize completes
    early_agent = tasks["reconcile"]["assigned_agent_id"]
    early_env = worker_kps[early_agent].build_signed_envelope(
        sender_id=early_agent,
        action="task.submit",
        task_ref=wf["task_ref"],
        payload={"status": "completed", "output": {}},
    )
    assert client.post(f"/api/v1/workflows/{wf_id}/tasks/reconcile/result", json=early_env).status_code == 409

    # Step 1: Normalize
    a1 = tasks["normalize"]["assigned_agent_id"]
    client.post(
        f"/api/v1/workflows/{wf_id}/tasks/normalize/accept",
        json=worker_kps[a1].build_signed_envelope(sender_id=a1, action="task.accept", task_ref=wf["task_ref"]),
    )
    norm_out = normalize_invoices_and_pos(data)
    r1 = client.post(
        f"/api/v1/workflows/{wf_id}/tasks/normalize/result",
        json=worker_kps[a1].build_signed_envelope(
            sender_id=a1,
            action="task.submit",
            task_ref=wf["task_ref"],
            payload={"status": "completed", "execution_mode": "deterministic_offline", "output": norm_out},
        ),
    )
    assert r1.status_code == 200

    # Duplicate result rejected
    dup_env = worker_kps[a1].build_signed_envelope(
        sender_id=a1,
        action="task.submit",
        task_ref=wf["task_ref"],
        payload={"status": "completed", "output": norm_out},
    )
    assert client.post(f"/api/v1/workflows/{wf_id}/tasks/normalize/result", json=dup_env).status_code == 409

    # Unauthorized agent cannot submit result for reconcile
    wrong_env = worker_kps[a1].build_signed_envelope(
        sender_id=a1,
        action="task.submit",
        task_ref=wf["task_ref"],
        payload={"status": "completed", "output": {}},
    )
    assert client.post(f"/api/v1/workflows/{wf_id}/tasks/reconcile/result", json=wrong_env).status_code == 403

    # Step 2: Reconcile
    a2 = tasks["reconcile"]["assigned_agent_id"]
    client.post(
        f"/api/v1/workflows/{wf_id}/tasks/reconcile/accept",
        json=worker_kps[a2].build_signed_envelope(sender_id=a2, action="task.accept", task_ref=wf["task_ref"]),
    )
    recon_out = reconcile_documents(norm_out)
    assert recon_out["net_variance"] == "33.00"
    assert recon_out["discrepancy_count"] == 1
    assert (
        client.post(
            f"/api/v1/workflows/{wf_id}/tasks/reconcile/result",
            json=worker_kps[a2].build_signed_envelope(
                sender_id=a2,
                action="task.submit",
                task_ref=wf["task_ref"],
                payload={"status": "completed", "execution_mode": "deterministic_offline", "output": recon_out},
            ),
        ).status_code
        == 200
    )

    # Step 3: Verify
    a3 = tasks["verify"]["assigned_agent_id"]
    client.post(
        f"/api/v1/workflows/{wf_id}/tasks/verify/accept",
        json=worker_kps[a3].build_signed_envelope(sender_id=a3, action="task.accept", task_ref=wf["task_ref"]),
    )
    verif_out = verify_and_report(data, recon_out)
    assert verif_out["verified"] is True
    final_resp = client.post(
        f"/api/v1/workflows/{wf_id}/tasks/verify/result",
        json=worker_kps[a3].build_signed_envelope(
            sender_id=a3,
            action="task.verify",
            task_ref=wf["task_ref"],
            payload={"status": "completed", "execution_mode": "deterministic_offline", "output": verif_out},
        ),
    )
    assert final_resp.status_code == 200
    final_wf = final_resp.json()
    assert final_wf["status"] == "completed"
    assert final_wf["progress_percent"] == 100.0

    # Workload released back to 0.0 after completion
    for wid in (w1_id, w2_id, w3_id):
        assert client.get(f"/api/v1/agents/{wid}").json()["current_workload"] == 0.0

    # Changed inputs produce genuinely different Decimal results (clean match)
    clean_data = _sample_invoice_data(unit_price="100.00")
    clean_recon = reconcile_documents(normalize_invoices_and_pos(clean_data))
    assert clean_recon["net_variance"] == "0.00"
    assert clean_recon["discrepancy_count"] == 0


def test_dag_cycle_detection_and_async_timeout() -> None:
    # Cycle detection
    with pytest.raises(AppError) as exc_info:
        topological_levels(
            [
                DagNode("a", ("c",)),
                DagNode("b", ("a",)),
                DagNode("c", ("b",)),
            ]
        )
    assert exc_info.value.code == "dag_cycle_detected"

    # Parallel wave + timeout handling
    timed_out_keys: list[str] = []

    async def _run():
        async def _runner(key: str, _deps: dict) -> dict:
            if key == "slow":
                await asyncio.sleep(0.5)
            return {"ok": key}

        async def _on_timeout(key: str, _limit: float) -> None:
            timed_out_keys.append(key)

        return await execute_dag_waves(
            [
                DagNode("fast", (), timeout_seconds=1.0),
                DagNode("slow", (), timeout_seconds=0.05),
                DagNode("downstream", ("fast", "slow"), timeout_seconds=1.0),
            ],
            _runner,
            on_timeout=_on_timeout,
        )

    outcome = asyncio.run(_run())
    assert outcome["levels"] == [["fast", "slow"], ["downstream"]]
    assert outcome["timed_out"] == ["slow"]
    assert timed_out_keys == ["slow"]
    assert "downstream" not in outcome["results"]


def test_human_cancellation_stops_scheduling_and_rejects_late_results(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "cancel-owner")
    coord_id, coord_kp = _register_agent(client, headers, "c-coord", "Coordinator", ["coordination"], ["task.assign"])
    w1_id, w1_kp = _register_agent(client, headers, "c-norm", "Normalizer", ["invoice_normalization"], ["task.accept", "task.submit"])
    w2_id, w2_kp = _register_agent(client, headers, "c-recon", "Reconciler", ["invoice_reconciliation"], ["task.accept", "task.submit"])
    w3_id, w3_kp = _register_agent(client, headers, "c-verif", "Verifier", ["independent_verification"], ["task.accept", "task.verify"])
    worker_kps = {w1_id: w1_kp, w2_id: w2_kp, w3_id: w3_kp}

    wf = _create_3_task_workflow(client, headers, "wf-cancel-1", _sample_invoice_data())
    wf_id = wf["id"]

    # Schedule first
    sched_env = coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf["task_ref"])
    wf = client.post(f"/api/v1/workflows/{wf_id}/schedule", json=sched_env).json()
    norm_agent = next(t["assigned_agent_id"] for t in wf["tasks"] if t["task_key"] == "normalize")

    # Authenticated human cancellation
    cancel_resp = client.post(
        f"/api/v1/workflows/{wf_id}/cancel",
        json={"reason": "Budget hold"},
        headers=headers,
    )
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["status"] == "cancelled"

    # Workload released on cancel
    assert client.get(f"/api/v1/agents/{norm_agent}").json()["current_workload"] == 0.0

    # Late accept & late result are rejected (409)
    late_acc = worker_kps[norm_agent].build_signed_envelope(
        sender_id=norm_agent, action="task.accept", task_ref=wf["task_ref"]
    )
    assert client.post(f"/api/v1/workflows/{wf_id}/tasks/normalize/accept", json=late_acc).status_code == 409

    late_res = worker_kps[norm_agent].build_signed_envelope(
        sender_id=norm_agent,
        action="task.submit",
        task_ref=wf["task_ref"],
        payload={"status": "completed", "output": {}},
    )
    assert client.post(f"/api/v1/workflows/{wf_id}/tasks/normalize/result", json=late_res).status_code == 409


def test_websocket_stream_endpoint_connects(client: TestClient, test_db_session: Session) -> None:
    headers = _provision_owner(test_db_session, "ws-owner")
    wf = _create_3_task_workflow(client, headers, "wf-ws-1", _sample_invoice_data())
    ticket = client.post(f"/api/v1/workflows/{wf['id']}/ws-ticket", headers=headers).json()["ticket"]
    with client.websocket_connect(f"/api/v1/workflows/{wf['id']}/ws?ticket={ticket}"):
        # Single-use workflow-scoped ticket connection established cleanly.
        assert True
