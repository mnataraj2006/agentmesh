"""Integration tests for Phase 5: Beta-Bayesian trust, independent verification, and auth."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect

from app.clients.agent_client import AgentKeypair
from app.modules.discovery.schemas import TaskDiscoveryRequest, TaskRoleRequirement
from app.modules.discovery.service import serialize_task_payload
from app.modules.orchestration.invoice_domain import normalize_invoices_and_pos
from app.modules.security.owners import provision_owner
from app.modules.trust.models import TaskOutcomeReceipt
from app.modules.trust.service import apply_receipt_to_trust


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


def _invoice_context() -> dict:
    return {
        "purchase_orders": [
            {
                "po_number": "PO-55",
                "vendor": "Acme",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "S1", "qty": "2", "unit_price": "100.00"}],
            }
        ],
        "invoices": [
            {
                "invoice_id": "INV-55",
                "po_number": "PO-55",
                "vendor": "Acme",
                "currency": "USD",
                "tax_rate": "0.10",
                "line_items": [{"sku": "S1", "qty": "2", "unit_price": "110.00"}],
            },
            {
                "invoice_id": "INV-56",
                "po_number": "PO-MISSING",
                "vendor": "Ghost",
                "currency": "USD",
                "tax_rate": "0.00",
                "line_items": [{"sku": "X1", "qty": "1", "unit_price": "40.00"}],
            },
        ],
    }


def _create_single_norm_wf(client: TestClient, headers: dict[str, str], ref: str, ctx: dict) -> dict:
    resp = client.post(
        "/api/v1/workflows",
        json={
            "task_ref": ref,
            "title": f"Trust Test {ref}",
            "context": ctx,
            "tasks": [
                {
                    "task_key": "normalize",
                    "role_name": "normalization",
                    "required_capabilities": ["invoice_normalization"],
                    "required_permissions": ["task.accept", "task.submit"],
                    "input_payload": ctx,
                }
            ],
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_cold_start_progression_bad_work_infra_failure_and_idempotency(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "trust-owner-1")
    coord_id, coord_kp = _register_agent(client, headers, "t-coord", "Coord", ["coord"], ["task.assign", "task.discover"])
    w_id, w_kp = _register_agent(client, headers, "t-norm", "Norm", ["invoice_normalization"], ["task.accept", "task.submit"])
    ctx = _invoice_context()

    # 1. Cold start Beta(2, 2)
    t0 = client.get(f"/api/v1/trust/agents/{w_id}", headers=headers).json()
    assert t0["alpha"] == 2.0
    assert t0["beta"] == 2.0
    assert t0["posterior_mean"] == 0.5
    assert t0["is_cold_start"] is True
    assert t0["trust_source"] == "beta_prior_cold_start"

    # 2. Verified success increases alpha & tightens confidence interval
    wf1 = _create_single_norm_wf(client, headers, "p5-wf-ok", ctx)
    client.post(
        f"/api/v1/workflows/{wf1['id']}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf1["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf1['id']}/tasks/normalize/accept",
        json=w_kp.build_signed_envelope(sender_id=w_id, action="task.accept", task_ref=wf1["task_ref"]),
    )
    good_out = normalize_invoices_and_pos(ctx)
    r1 = client.post(
        f"/api/v1/workflows/{wf1['id']}/tasks/normalize/result",
        json=w_kp.build_signed_envelope(
            sender_id=w_id,
            action="task.submit",
            task_ref=wf1["task_ref"],
            payload={"status": "completed", "output": good_out},
        ),
    )
    assert r1.status_code == 200
    t1 = client.get(f"/api/v1/trust/agents/{w_id}", headers=headers).json()
    assert t1["alpha"] == 3.0
    assert t1["beta"] == 2.0
    assert t1["posterior_mean"] == 0.6
    assert t1["confidence"] > t0["confidence"]
    assert t1["is_cold_start"] is False

    # 3. Duplicate receipt application is idempotent (no double-counting!)
    receipt = test_db_session.query(TaskOutcomeReceipt).filter_by(agent_id=w_id).first()
    assert receipt is not None
    assert apply_receipt_to_trust(test_db_session, receipt, reason="dup test") is None
    assert client.get(f"/api/v1/trust/agents/{w_id}", headers=headers).json()["alpha"] == 3.0

    # 4. Tampered output WITH fake verified=True flag -> attributable_failure -> beta increases!
    wf2 = _create_single_norm_wf(client, headers, "p5-wf-bad", ctx)
    client.post(
        f"/api/v1/workflows/{wf2['id']}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf2["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf2['id']}/tasks/normalize/accept",
        json=w_kp.build_signed_envelope(sender_id=w_id, action="task.accept", task_ref=wf2["task_ref"]),
    )
    bad_out = normalize_invoices_and_pos(ctx)
    bad_out["normalized_invoices"][0]["computed_total"] = "1.00"
    bad_out["verified"] = True
    client.post(
        f"/api/v1/workflows/{wf2['id']}/tasks/normalize/result",
        json=w_kp.build_signed_envelope(
            sender_id=w_id,
            action="task.submit",
            task_ref=wf2["task_ref"],
            payload={"status": "completed", "output": bad_out},
        ),
    )
    t2 = client.get(f"/api/v1/trust/agents/{w_id}", headers=headers).json()
    assert t2["alpha"] == 3.0
    assert t2["beta"] == 3.0
    assert t2["attributable_failures"] == 1
    assert t2["posterior_mean"] == 0.5

    # 5. Infrastructure failure (status=failed) does NOT penalize alpha/beta!
    wf3 = _create_single_norm_wf(client, headers, "p5-wf-infra", ctx)
    client.post(
        f"/api/v1/workflows/{wf3['id']}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf3["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf3['id']}/tasks/normalize/accept",
        json=w_kp.build_signed_envelope(sender_id=w_id, action="task.accept", task_ref=wf3["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf3['id']}/tasks/normalize/result",
        json=w_kp.build_signed_envelope(
            sender_id=w_id,
            action="task.submit",
            task_ref=wf3["task_ref"],
            payload={"status": "failed", "output": {}, "error_message": "network timeout"},
        ),
    )
    t3 = client.get(f"/api/v1/trust/agents/{w_id}", headers=headers).json()
    assert t3["alpha"] == 3.0
    assert t3["beta"] == 3.0
    assert t3["infra_failures"] == 1

    # Evidence & history APIs return receipts and transitions
    history = client.get(f"/api/v1/trust/agents/{w_id}/history", headers=headers).json()
    evidence = client.get(f"/api/v1/trust/agents/{w_id}/evidence", headers=headers).json()
    assert len(history) == 3
    assert len(evidence) == 3
    assert {e["outcome"] for e in history} == {"verified_success", "attributable_failure", "infra_failure"}


def test_receipt_gated_feedback_anti_sybil_and_zero_trust_effect(
    client: TestClient, test_db_session: Session
) -> None:
    owner1 = _provision_owner(test_db_session, "fb-owner-1")
    owner2 = _provision_owner(test_db_session, "fb-owner-2")

    coord_id, coord_kp = _register_agent(client, owner1, "fb-coord", "Coord", ["coord"], ["task.assign"])
    subject_id, subject_kp = _register_agent(client, owner1, "fb-subj", "Norm", ["invoice_normalization"], ["task.accept", "task.submit", "review.submit"])
    sybil_id, sybil_kp = _register_agent(client, owner1, "fb-sybil", "Sybil", ["misc"], ["review.submit"])
    peer_id, peer_kp = _register_agent(client, owner2, "fb-peer", "Peer", ["misc"], ["review.submit"])

    ctx = _invoice_context()
    wf = _create_single_norm_wf(client, owner1, "p5-wf-fb", ctx)
    client.post(
        f"/api/v1/workflows/{wf['id']}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf['id']}/tasks/normalize/accept",
        json=subject_kp.build_signed_envelope(sender_id=subject_id, action="task.accept", task_ref=wf["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf['id']}/tasks/normalize/result",
        json=subject_kp.build_signed_envelope(
            sender_id=subject_id,
            action="task.submit",
            task_ref=wf["task_ref"],
            payload={"status": "completed", "output": normalize_invoices_and_pos(ctx)},
        ),
    )

    receipt_id = client.get(f"/api/v1/trust/agents/{subject_id}/evidence", headers=owner1).json()[0]["id"]
    trust_before = client.get(f"/api/v1/trust/agents/{subject_id}", headers=owner1).json()

    # Fake/missing receipt rejected
    assert (
        client.post(
            "/api/v1/trust/feedback",
            json=peer_kp.build_signed_envelope(
                sender_id=peer_id, action="review.submit",
                payload={"receipt_id": "rcp_nonexistent", "rating": 5},
            ),
        ).status_code
        == 404
    )

    # Self-review rejected
    assert (
        client.post(
            "/api/v1/trust/feedback",
            json=subject_kp.build_signed_envelope(
                sender_id=subject_id, action="review.submit",
                payload={"receipt_id": receipt_id, "rating": 5},
            ),
        ).status_code
        == 403
    )

    # Same-owner Sybil review rejected
    assert (
        client.post(
            "/api/v1/trust/feedback",
            json=sybil_kp.build_signed_envelope(
                sender_id=sybil_id, action="review.submit",
                payload={"receipt_id": receipt_id, "rating": 5},
            ),
        ).status_code
        == 403
    )

    # Valid cross-owner review accepted, duplicate rejected, trust UNCHANGED
    fb_ok = client.post(
        "/api/v1/trust/feedback",
        json=peer_kp.build_signed_envelope(
            sender_id=peer_id, action="review.submit",
            payload={"receipt_id": receipt_id, "rating": 1, "comment": "audit note"},
        ),
    )
    assert fb_ok.status_code == 201
    assert fb_ok.json()["affects_trust_directly"] is False

    assert (
        client.post(
            "/api/v1/trust/feedback",
            json=peer_kp.build_signed_envelope(
                sender_id=peer_id, action="review.submit",
                payload={"receipt_id": receipt_id, "rating": 1},
            ),
        ).status_code
        == 409
    )

    trust_after = client.get(f"/api/v1/trust/agents/{subject_id}", headers=owner1).json()
    assert trust_after["alpha"] == trust_before["alpha"]
    assert trust_after["beta"] == trust_before["beta"]
    assert trust_after["posterior_mean"] == trust_before["posterior_mean"]


def test_stam_ranking_shifts_with_persisted_trust(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "rank-owner")
    coord_id, coord_kp = _register_agent(client, headers, "r-coord", "Coord", ["coord"], ["task.discover", "task.assign"])
    agent_a, a_kp = _register_agent(client, headers, "r-agent-a", "Norm", ["invoice_normalization"], ["task.accept", "task.submit"])
    agent_b, _b_kp = _register_agent(client, headers, "r-agent-b", "Norm", ["invoice_normalization"], ["task.accept", "task.submit"])

    # Give agent_a 1 verified success via real workflow (mean moves 0.50 -> 0.60 while agent_b stays 0.50)
    ctx = _invoice_context()
    wf = _create_single_norm_wf(client, headers, "p5-wf-rank", ctx)
    scheduled = client.post(
        f"/api/v1/workflows/{wf['id']}/schedule",
        json=coord_kp.build_signed_envelope(sender_id=coord_id, action="task.assign", task_ref=wf["task_ref"]),
    ).json()
    winner_id = scheduled["tasks"][0]["assigned_agent_id"]
    winner_kp = a_kp if winner_id == agent_a else _b_kp
    client.post(
        f"/api/v1/workflows/{wf['id']}/tasks/normalize/accept",
        json=winner_kp.build_signed_envelope(sender_id=winner_id, action="task.accept", task_ref=wf["task_ref"]),
    )
    client.post(
        f"/api/v1/workflows/{wf['id']}/tasks/normalize/result",
        json=winner_kp.build_signed_envelope(
            sender_id=winner_id,
            action="task.submit",
            task_ref=wf["task_ref"],
            payload={"status": "completed", "output": normalize_invoices_and_pos(ctx)},
        ),
    )

    disc_req = TaskDiscoveryRequest(
        task_ref="rank-check",
        title="Check STAM Trust Ranking",
        roles=[TaskRoleRequirement(role_name="norm", required_capabilities=["invoice_normalization"])],
    )
    disc_resp = client.post(
        "/api/v1/discovery/discover",
        json=coord_kp.build_signed_envelope(
            sender_id=coord_id, action="task.discover", payload=serialize_task_payload(disc_req)
        ),
    )
    assert disc_resp.status_code == 200
    candidates = disc_resp.json()["roles"][0]["candidates"]
    assert candidates[0]["agent_id"] == winner_id
    assert candidates[0]["score"]["trust_source"] == "beta_bayesian_persisted"
    assert candidates[0]["score"]["trust_score"] == 0.6
    assert candidates[1]["score"]["trust_source"] == "beta_prior_cold_start"
    assert candidates[1]["score"]["trust_score"] == 0.5


def test_workflow_get_and_websocket_authorization(
    client: TestClient, test_db_session: Session
) -> None:
    owner1 = _provision_owner(test_db_session, "wf-auth-1")
    owner2 = _provision_owner(test_db_session, "wf-auth-2")
    wf = _create_single_norm_wf(client, owner1, "p5-wf-auth", _invoice_context())
    wf_id = wf["id"]

    # Unauthenticated GET rejected
    assert client.get(f"/api/v1/workflows/{wf_id}").status_code == 401
    assert client.get("/api/v1/workflows").status_code == 401

    # Cross-owner GET rejected (403); list only shows own workflows
    assert client.get(f"/api/v1/workflows/{wf_id}", headers=owner2).status_code == 403
    assert client.get("/api/v1/workflows", headers=owner2).json() == []
    assert client.get(f"/api/v1/workflows/{wf_id}", headers=owner1).status_code == 200

    # WebSocket rejects unauthenticated & cross-owner connections
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/v1/workflows/{wf_id}/ws"):
            pass

    other_key = owner2["X-Owner-API-Key"]
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/api/v1/workflows/{wf_id}/ws?api_key={other_key}"):
            pass
