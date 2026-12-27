"""Integration tests for Phase 2: Agent Registry, Owner Auth, Ed25519 Identity, and Audit."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.clients.agent_client import AgentKeypair
from app.modules.audit.models import AuditLog
from app.modules.identity.models import IdentityChallenge
from app.modules.security.owners import provision_owner


def _create_owner_and_headers(db: Session, name: str) -> tuple[str, dict[str, str]]:
    owner, raw_key = provision_owner(db, name=name)
    return owner.id, {"X-Owner-API-Key": raw_key}


def _register_agent(
    client: TestClient,
    headers: dict[str, str],
    keypair: AgentKeypair,
    *,
    name: str = "agent-alpha",
    role: str = "Researcher",
    capabilities: list[str] | None = None,
    permissions: list[str] | None = None,
) -> dict:
    resp = client.post(
        "/api/v1/agents",
        json={
            "name": name,
            "role": role,
            "capabilities": capabilities or ["research"],
            "permissions": permissions or ["agent.ping", "task.submit"],
            "public_key_pem": keypair.public_key_pem,
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_agent_lifecycle_and_owner_binding(client: TestClient, test_db_session: Session) -> None:
    owner_id, headers = _create_owner_and_headers(test_db_session, "owner-one")
    keypair = AgentKeypair.generate()

    # Reject arbitrary owner ID injection in request payload.
    bad_resp = client.post(
        "/api/v1/agents",
        json={
            "name": "spoof-owner-agent",
            "role": "Worker",
            "owner_id": "fake-owner-999",
        },
        headers=headers,
    )
    assert bad_resp.status_code == 422

    created = _register_agent(client, headers, keypair)
    assert created["owner_id"] == owner_id
    assert created["owner"] == "owner-one"
    assert created["key_fingerprint"] is not None
    assert created["is_active"] is True

    agent_id = created["id"]

    # Retrieval
    get_resp = client.get(f"/api/v1/agents/{agent_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["name"] == "agent-alpha"

    # Profile update
    patch_resp = client.patch(
        f"/api/v1/agents/{agent_id}",
        json={"role": "Senior Researcher"},
        headers=headers,
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["role"] == "Senior Researcher"

    # Capability & permission updates
    cap_resp = client.put(
        f"/api/v1/agents/{agent_id}/capabilities",
        json={"capabilities": ["research", "synthesis", "research"]},
        headers=headers,
    )
    assert cap_resp.status_code == 200
    assert cap_resp.json()["capabilities"] == ["research", "synthesis"]

    perm_resp = client.put(
        f"/api/v1/agents/{agent_id}/permissions",
        json={"permissions": ["agent.ping", "task.verify"]},
        headers=headers,
    )
    assert perm_resp.status_code == 200
    assert perm_resp.json()["permissions"] == ["agent.ping", "task.verify"]

    # Verify real audit trail via authenticated endpoint
    audit_resp = client.get("/api/v1/audit/events", headers=headers)
    assert audit_resp.status_code == 200
    event_types = {e["event_type"] for e in audit_resp.json()}
    assert {
        "owner.provisioned",
        "agent.registered",
        "agent.updated",
        "agent.capabilities_updated",
        "agent.permissions_updated",
    }.issubset(event_types)


def test_unauthorized_owner_operations_blocked(client: TestClient, test_db_session: Session) -> None:
    _owner1_id, headers1 = _create_owner_and_headers(test_db_session, "legit-owner")
    _owner2_id, headers2 = _create_owner_and_headers(test_db_session, "other-owner")
    keypair = AgentKeypair.generate()
    agent = _register_agent(client, headers1, keypair, name="owned-agent")
    agent_id = agent["id"]

    # Missing API key
    r_missing = client.post(
        "/api/v1/agents",
        json={"name": "no-auth", "role": "Worker"},
    )
    assert r_missing.status_code == 401

    # Invalid API key
    r_invalid = client.post(
        "/api/v1/agents",
        json={"name": "bad-auth", "role": "Worker"},
        headers={"X-Owner-API-Key": "amk_invalid_key_123456"},
    )
    assert r_invalid.status_code == 401

    # Cross-owner update & deactivate attempts
    r_patch = client.patch(f"/api/v1/agents/{agent_id}", json={"role": "Hijacked"}, headers=headers2)
    assert r_patch.status_code == 403

    r_perm = client.put(
        f"/api/v1/agents/{agent_id}/permissions",
        json={"permissions": ["review.submit"]},
        headers=headers2,
    )
    assert r_perm.status_code == 403

    r_deact = client.post(f"/api/v1/agents/{agent_id}/deactivate", headers=headers2)
    assert r_deact.status_code == 403

    # Audit recorded both unauthorized and forbidden owner events
    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert "auth.unauthorized" in events
    assert "auth.forbidden_owner" in events


def test_valid_challenge_response_and_replay_rejected(
    client: TestClient, test_db_session: Session
) -> None:
    _, headers = _create_owner_and_headers(test_db_session, "auth-owner")
    keypair = AgentKeypair.generate()
    agent = _register_agent(client, headers, keypair, name="challenge-agent")
    agent_id = agent["id"]

    chl_resp = client.post("/api/v1/identity/challenges", json={"agent_id": agent_id})
    assert chl_resp.status_code == 201
    chl = chl_resp.json()

    sig = keypair.sign_canonical_dict(chl["canonical_payload"])
    ver_resp = client.post(
        "/api/v1/identity/verify",
        json={
            "agent_id": agent_id,
            "challenge_id": chl["challenge_id"],
            "signature": sig,
        },
    )
    assert ver_resp.status_code == 200
    assert ver_resp.json()["verified"] is True

    # Replay the exact same challenge response
    replay_resp = client.post(
        "/api/v1/identity/verify",
        json={
            "agent_id": agent_id,
            "challenge_id": chl["challenge_id"],
            "signature": sig,
        },
    )
    assert replay_resp.status_code == 401

    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert "identity.challenge_verified" in events
    assert "identity.replay_detected" in events


def test_forged_signature_impersonation_and_expired_challenge(
    client: TestClient, test_db_session: Session
) -> None:
    _, headers = _create_owner_and_headers(test_db_session, "sec-owner")
    legit_keys = AgentKeypair.generate()
    attacker_keys = AgentKeypair.generate()
    agent = _register_agent(client, headers, legit_keys, name="target-agent")
    agent_id = agent["id"]

    # Forged signature on challenge (impersonation attack)
    chl1 = client.post("/api/v1/identity/challenges", json={"agent_id": agent_id}).json()
    forged_sig = attacker_keys.sign_canonical_dict(chl1["canonical_payload"])
    r_forged = client.post(
        "/api/v1/identity/verify",
        json={
            "agent_id": agent_id,
            "challenge_id": chl1["challenge_id"],
            "signature": forged_sig,
        },
    )
    assert r_forged.status_code == 401

    # Expired challenge
    chl2 = client.post("/api/v1/identity/challenges", json={"agent_id": agent_id}).json()
    row = test_db_session.get(IdentityChallenge, chl2["challenge_id"])
    assert row is not None
    row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    test_db_session.commit()

    valid_sig_expired = legit_keys.sign_canonical_dict(chl2["canonical_payload"])
    r_expired = client.post(
        "/api/v1/identity/verify",
        json={
            "agent_id": agent_id,
            "challenge_id": chl2["challenge_id"],
            "signature": valid_sig_expired,
        },
    )
    assert r_expired.status_code == 401

    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert "identity.impersonation_attempt" in events
    assert "identity.expired_challenge" in events


def test_signed_message_envelope_security_checks(
    client: TestClient, test_db_session: Session
) -> None:
    _, headers = _create_owner_and_headers(test_db_session, "msg-owner")
    legit_keys = AgentKeypair.generate()
    attacker_keys = AgentKeypair.generate()
    agent = _register_agent(
        client,
        headers,
        legit_keys,
        name="envelope-agent",
        permissions=["agent.ping", "task.submit"],
    )
    agent_id = agent["id"]

    # 1. Valid canonical signed envelope
    env = legit_keys.build_signed_envelope(
        sender_id=agent_id,
        action="task.submit",
        task_ref="task-001",
        payload={"summary": "verified work"},
        nonce="unique-nonce-0001",
    )
    r_ok = client.post("/api/v1/identity/messages/verify", json=env)
    assert r_ok.status_code == 200
    assert r_ok.json()["verified"] is True

    # 2. Replay same nonce
    r_replay = client.post("/api/v1/identity/messages/verify", json=env)
    assert r_replay.status_code == 401

    # 3. Forged signature (attacker signs claiming legit sender_id)
    forged_env = attacker_keys.build_signed_envelope(
        sender_id=agent_id,
        action="task.submit",
        task_ref="task-001",
        payload={"summary": "tampered"},
        nonce="unique-nonce-0002",
    )
    r_forged = client.post("/api/v1/identity/messages/verify", json=forged_env)
    assert r_forged.status_code == 401

    # 4. Expired message timestamp
    old_ts = (datetime.now(timezone.utc) - timedelta(minutes=15)).replace(microsecond=0).isoformat()
    expired_env = legit_keys.build_signed_envelope(
        sender_id=agent_id,
        action="agent.ping",
        nonce="unique-nonce-0003",
        timestamp=old_ts,
    )
    r_expired = client.post("/api/v1/identity/messages/verify", json=expired_env)
    assert r_expired.status_code == 401

    # 5. Permission violation (valid signature, disallowed action for agent)
    unperm_env = legit_keys.build_signed_envelope(
        sender_id=agent_id,
        action="review.submit",
        task_ref="task-001",
        nonce="unique-nonce-0004",
    )
    r_unperm = client.post("/api/v1/identity/messages/verify", json=unperm_env)
    assert r_unperm.status_code == 403

    # 6. Action outside platform scope
    bad_scope_env = legit_keys.build_signed_envelope(
        sender_id=agent_id,
        action="admin.drop_database",
        nonce="unique-nonce-0005",
    )
    r_scope = client.post("/api/v1/identity/messages/verify", json=bad_scope_env)
    assert r_scope.status_code == 403

    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert {
        "identity.message_verified",
        "identity.replay_detected",
        "identity.forged_signature",
        "identity.expired_message",
        "auth.permission_denied",
    }.issubset(events)


def test_deactivated_agent_rejected_everywhere(
    client: TestClient, test_db_session: Session
) -> None:
    _, headers = _create_owner_and_headers(test_db_session, "deact-owner")
    keypair = AgentKeypair.generate()
    agent = _register_agent(client, headers, keypair, name="soon-inactive")
    agent_id = agent["id"]

    # Issue a challenge before deactivation
    chl = client.post("/api/v1/identity/challenges", json={"agent_id": agent_id}).json()

    # Deactivate
    r_deact = client.post(f"/api/v1/agents/{agent_id}/deactivate", headers=headers)
    assert r_deact.status_code == 200
    assert r_deact.json()["is_active"] is False

    # Cannot update after deactivation
    r_upd = client.patch(f"/api/v1/agents/{agent_id}", json={"role": "Ghost"}, headers=headers)
    assert r_upd.status_code == 403

    # Cannot issue new challenge
    r_chl = client.post("/api/v1/identity/challenges", json={"agent_id": agent_id})
    assert r_chl.status_code == 403

    # Cannot verify pre-issued challenge
    sig = keypair.sign_canonical_dict(chl["canonical_payload"])
    r_ver = client.post(
        "/api/v1/identity/verify",
        json={"agent_id": agent_id, "challenge_id": chl["challenge_id"], "signature": sig},
    )
    assert r_ver.status_code == 403

    # Cannot submit signed message
    env = keypair.build_signed_envelope(sender_id=agent_id, action="agent.ping", nonce="nonce-deact-1")
    r_msg = client.post("/api/v1/identity/messages/verify", json=env)
    assert r_msg.status_code == 403

    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert "agent.deactivated" in events
    assert "agent.deactivated_rejected" in events
