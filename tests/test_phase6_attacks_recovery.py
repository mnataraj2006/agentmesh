"""Integration tests for Phase 6: Attack Lab, self-healing recovery, and WS tickets."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect

from app.clients.agent_client import AgentKeypair
from app.modules.orchestration.invoice_domain import normalize_invoices_and_pos
from app.modules.security.owners import provision_owner


def _provision_owner(db: Session, name: str) -> dict[str, str]:
    _owner, raw = provision_owner(db, name=name)
    return {"X-Owner-API-Key": raw}


def _register_agent(
    client: TestClient,
    headers: dict[str, str],
    name: str,
    caps: list[str],
    perms: list[str],
) -> tuple[str, AgentKeypair]:
    kp = AgentKeypair.generate()
    resp = client.post(
        "/api/v1/agents",
        json={
            "name": name,
            "role": "Worker",
            "capabilities": caps,
            "permissions": perms,
            "public_key_pem": kp.public_key_pem,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"], kp


def _invoice_ctx() -> dict:
    return {
        "purchase_orders": [
            {
                "po_number": "PO-6",
                "vendor": "Acme",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "S6", "qty": "1", "unit_price": "100.00"}],
            }
        ],
        "invoices": [
            {
                "invoice_id": "INV-6",
                "po_number": "PO-6",
                "vendor": "Acme",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "S6", "qty": "1", "unit_price": "100.00"}],
            }
        ],
    }


def test_attack_lab_all_three_attacks_and_history(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "lab-api-owner")

    # Unauthenticated blocked
    assert client.post("/api/v1/security/attacks/all/run").status_code == 401

    resp = client.post("/api/v1/security/attacks/all/run", headers=headers)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["total"] == 3
    assert body["passed"] == 3

    by_type = {r["attack_type"]: r for r in body["runs"]}
    assert by_type["impersonation"]["trust_before"] == by_type["impersonation"]["trust_after"]
    assert by_type["fake_reviews"]["trust_before"] == by_type["fake_reviews"]["trust_after"]
    assert by_type["bad_work"]["trust_after"]["mean"] < by_type["bad_work"]["trust_before"]["mean"]
    assert by_type["bad_work"]["actual_response"]["recovery_status"] == "recovered"

    hist = client.get("/api/v1/security/attacks", headers=headers)
    assert hist.status_code == 200
    assert len(hist.json()) == 3


def test_stale_result_timeout_recovery_exhausted_and_workload_consistency(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "rec-owner")
    coord_id, coord_kp = _register_agent(client, headers, "rec-coord", ["coord"], ["task.assign"])
    w1_id, w1_kp = _register_agent(client, headers, "rec-w1", ["cap_rec_only"], ["task.accept", "task.submit"])
    w2_id, w2_kp = _register_agent(client, headers, "rec-w2", ["cap_rec_only"], ["task.accept", "task.submit"])
    kps = {w1_id: w1_kp, w2_id: w2_kp}

    ctx = _invoice_ctx()
    wf = client.post(
        "/api/v1/workflows",
        json={
            "task_ref": "wf-rec-1",
            "title": "Timeout Recovery Test",
            "context": ctx,
            "tasks": [
                {
                    "task_key": "normalize",
                    "role_name": "normalization",
                    "required_capabilities": ["cap_rec_only"],
                    "required_permissions": ["task.accept", "task.submit"],
                    "max_attempts": 2,
                    "input_payload": ctx,
                }
            ],
        },
        headers=headers,
    ).json()
    wf_id = wf["id"]

    # Schedule attempt 1
    sched = client.post(
        f"/api/v1/workflows/{wf_id}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf["task_ref"]),
    ).json()
    first_agent = sched["tasks"][0]["assigned_agent_id"]
    assert client.get(f"/api/v1/agents/{first_agent}").json()["current_workload"] == 0.25

    # Simulate timeout (infra_failure) with auto_recover=True
    to_resp = client.post(
        f"/api/v1/workflows/{wf_id}/tasks/normalize/timeout?auto_recover=true",
        headers=headers,
    )
    assert to_resp.status_code == 200
    rec = to_resp.json()
    assert rec["recovered"] is True
    assert rec["attempt"] == 2
    second_agent = rec["new_agent_id"]
    assert second_agent != first_agent

    # First agent's workload released to 0.0 AND trust NOT penalized by infra timeout!
    assert client.get(f"/api/v1/agents/{first_agent}").json()["current_workload"] == 0.0
    t_first = client.get(f"/api/v1/trust/agents/{first_agent}", headers=headers).json()
    assert t_first["beta"] == 2.0
    assert t_first["infra_failures"] == 1

    # Second agent has active workload 0.25
    assert client.get(f"/api/v1/agents/{second_agent}").json()["current_workload"] == 0.25

    # Stale attempt=1 result rejected with 409
    stale_env = kps[second_agent].build_signed_envelope(
        sender_id=second_agent,
        action="task.submit",
        task_ref=wf["task_ref"],
        payload={"status": "completed", "attempt": 1, "output": normalize_invoices_and_pos(ctx)},
    )
    assert client.post(f"/api/v1/workflows/{wf_id}/tasks/normalize/result", json=stale_env).status_code == 409

    # Valid attempt=2 result succeeds & marks recovered
    client.post(
        f"/api/v1/workflows/{wf_id}/tasks/normalize/accept",
        json=kps[second_agent].build_signed_envelope(sender_id=second_agent, action="task.accept", task_ref=wf["task_ref"]),
    )
    ok_resp = client.post(
        f"/api/v1/workflows/{wf_id}/tasks/normalize/result",
        json=kps[second_agent].build_signed_envelope(
            sender_id=second_agent,
            action="task.submit",
            task_ref=wf["task_ref"],
            payload={"status": "completed", "attempt": 2, "output": normalize_invoices_and_pos(ctx)},
        ),
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["status"] == "completed"
    assert client.get(f"/api/v1/agents/{second_agent}").json()["current_workload"] == 0.0

    rec_status = client.get(f"/api/v1/workflows/{wf_id}/recovery", headers=headers).json()
    assert rec_status["metrics"]["total_reassignments"] == 1
    assert rec_status["metrics"]["recovered_tasks"] == 1

    # Exhausted retries test (max_attempts=1)
    wf_ex = client.post(
        "/api/v1/workflows",
        json={
            "task_ref": "wf-rec-ex",
            "title": "Exhausted Retry Test",
            "context": ctx,
            "tasks": [
                {
                    "task_key": "normalize",
                    "role_name": "normalization",
                    "required_capabilities": ["cap_rec_only"],
                    "required_permissions": ["task.accept", "task.submit"],
                    "max_attempts": 1,
                    "input_payload": ctx,
                }
            ],
        },
        headers=headers,
    ).json()
    client.post(
        f"/api/v1/workflows/{wf_ex['id']}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf_ex["task_ref"]),
    )
    ex_resp = client.post(
        f"/api/v1/workflows/{wf_ex['id']}/tasks/normalize/timeout?auto_recover=true",
        headers=headers,
    ).json()
    assert ex_resp["recovered"] is False
    assert ex_resp["recovery_status"] == "exhausted"


def test_ws_tickets_are_single_use_and_workflow_scoped(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "wst-owner")
    ctx = _invoice_ctx()
    wf1 = client.post(
        "/api/v1/workflows",
        json={
            "task_ref": "wf-wst-1", "title": "WS1", "context": ctx,
            "tasks": [{"task_key": "t1", "role_name": "norm", "required_capabilities": ["x"]}],
        },
        headers=headers,
    ).json()
    wf2 = client.post(
        "/api/v1/workflows",
        json={
            "task_ref": "wf-wst-2", "title": "WS2", "context": ctx,
            "tasks": [{"task_key": "t1", "role_name": "norm", "required_capabilities": ["x"]}],
        },
        headers=headers,
    ).json()

    # Old long-lived ?api_key= query param is no longer accepted
    raw_key = headers["X-Owner-API-Key"]
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/v1/workflows/{wf1['id']}/ws?api_key={raw_key}"):
            pass

    ticket = client.post(f"/api/v1/workflows/{wf1['id']}/ws-ticket", headers=headers).json()["ticket"]

    # Wrong workflow rejected
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/v1/workflows/{wf2['id']}/ws?ticket={ticket}"):
            pass

    # Valid workflow connects once
    with client.websocket_connect(f"/api/v1/workflows/{wf1['id']}/ws?ticket={ticket}"):
        assert True

    # Replay of same single-use ticket rejected
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/v1/workflows/{wf1['id']}/ws?ticket={ticket}"):
            pass
