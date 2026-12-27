"""Integration tests for Phase 3: STAM (Secure Trust-Aware Agent Matching)."""

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.clients.agent_client import AgentKeypair
from app.modules.audit.models import AuditLog
from app.modules.discovery.matcher import CapabilityMatcher
from app.modules.discovery.schemas import TaskDiscoveryRequest, TaskRoleRequirement
from app.modules.discovery.service import (
    AgentSnapshot,
    run_team_assignment_on_snapshots,
    serialize_task_payload,
)
from app.modules.security.owners import provision_owner


def _provision_owner(db: Session, name: str) -> dict[str, str]:
    _owner, raw_key = provision_owner(db, name=name)
    return {"X-Owner-API-Key": raw_key}


def _register_agent(
    client: TestClient,
    headers: dict[str, str],
    keypair: AgentKeypair | None,
    *,
    name: str,
    role: str = "Specialist",
    capabilities: list[str],
    permissions: list[str],
) -> dict:
    payload: dict = {
        "name": name,
        "role": role,
        "capabilities": capabilities,
        "permissions": permissions,
    }
    if keypair is not None:
        payload["public_key_pem"] = keypair.public_key_pem
    resp = client.post("/api/v1/agents", json=payload, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_discovery_eligibility_and_explainable_scores(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "stam-owner-1")
    req_keys = AgentKeypair.generate()
    good_keys = AgentKeypair.generate()
    unavail_keys = AgentKeypair.generate()
    deact_keys = AgentKeypair.generate()
    noperm_keys = AgentKeypair.generate()

    requester = _register_agent(
        client,
        headers,
        req_keys,
        name="coordinator-agent",
        capabilities=["orchestration"],
        permissions=["task.discover", "task.assign"],
    )
    good = _register_agent(
        client,
        headers,
        good_keys,
        name="researcher-good",
        capabilities=["web_research", "citation_check", "summarization"],
        permissions=["task.submit"],
    )
    unavail = _register_agent(
        client,
        headers,
        unavail_keys,
        name="researcher-busy",
        capabilities=["web_research", "citation_check"],
        permissions=["task.submit"],
    )
    deact = _register_agent(
        client,
        headers,
        deact_keys,
        name="researcher-deactivated",
        capabilities=["web_research", "citation_check"],
        permissions=["task.submit"],
    )
    noperm = _register_agent(
        client,
        headers,
        noperm_keys,
        name="researcher-no-perm",
        capabilities=["web_research", "citation_check"],
        permissions=["agent.ping"],
    )
    no_key = _register_agent(
        client,
        headers,
        None,
        name="researcher-no-key",
        capabilities=["web_research", "citation_check"],
        permissions=["task.submit"],
    )

    # Mark unavailable & deactivated
    assert (
        client.put(
            f"/api/v1/agents/{unavail['id']}/availability",
            json={"is_available": False, "current_workload": 0.9},
            headers=headers,
        ).status_code
        == 200
    )
    assert (
        client.post(f"/api/v1/agents/{deact['id']}/deactivate", headers=headers).status_code == 200
    )

    task = TaskDiscoveryRequest(
        task_ref="task-disc-001",
        title="Literature Review",
        roles=[
            TaskRoleRequirement(
                role_name="researcher",
                required_capabilities=["web_research", "citation_check"],
                required_permissions=["task.submit"],
                min_capability_score=0.3,
            )
        ],
    )
    envelope = req_keys.build_signed_envelope(
        sender_id=requester["id"],
        action="task.discover",
        task_ref=task.task_ref,
        payload=serialize_task_payload(task),
        nonce="stam-disc-nonce-001",
    )

    resp = client.post("/api/v1/discovery/discover", json=envelope)
    assert resp.status_code == 200, resp.text
    body = resp.json()

    # Explicit matcher backend & Beta(2,2) cold-start trust policy documented
    assert body["matcher_backend"] in {"sentence_transformers", "lexical_cosine_fallback"}
    assert "beta(2, 2)" in body["trust_policy"].lower()
    # Never leak private keys or public keys in discovery output
    raw_text = resp.text
    assert "PRIVATE KEY" not in raw_text
    assert "PUBLIC KEY" not in raw_text

    role_res = body["roles"][0]
    assert role_res["eligible_count"] == 1
    assert role_res["candidates"][0]["agent_id"] == good["id"]
    score = role_res["candidates"][0]["score"]
    assert score["trust_score"] == 0.5
    assert score["trust_source"] == "beta_prior_cold_start"
    assert score["capability_score"] >= 0.3

    reasons_by_id = {e["agent_id"]: e["reason"] for e in role_res["exclusions"]}
    assert reasons_by_id[unavail["id"]] == "unavailable"
    assert reasons_by_id[deact["id"]] == "deactivated"
    assert reasons_by_id[noperm["id"]] == "missing_permissions"
    assert reasons_by_id[no_key["id"]] == "missing_public_key"

    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert "discovery.executed" in events


def test_hungarian_beats_greedy_for_distinct_team_assignment() -> None:
    """Construct a case where Greedy picks A for role_1 leaving role_2 infeasible,
    while Hungarian assigns B->role_1 and A->role_2 cleanly."""
    matcher = CapabilityMatcher(use_sentence_transformers=False)
    agents = [
        AgentSnapshot(
            id="agt_a",
            name="agent-a",
            role="Generalist",
            capabilities=("web_research", "data_analysis", "sql_querying"),
            permissions=("task.submit",),
            has_public_key=True,
            is_active=True,
            is_available=True,
            current_workload=0.0,
            trust_score=0.5,
        ),
        AgentSnapshot(
            id="agt_b",
            name="agent-b",
            role="Researcher",
            capabilities=("web_research", "citation_check"),
            permissions=("task.submit",),
            has_public_key=True,
            is_active=True,
            is_available=True,
            current_workload=0.95,
            trust_score=0.5,
        ),
    ]
    roles = [
        TaskRoleRequirement(
            role_name="research_lead",
            required_capabilities=["web_research"],
            required_permissions=["task.submit"],
            min_capability_score=0.3,
        ),
        TaskRoleRequirement(
            role_name="data_analyst",
            required_capabilities=["data_analysis", "sql_querying"],
            required_permissions=["task.submit"],
            min_capability_score=0.5,
        ),
    ]

    res_greedy = run_team_assignment_on_snapshots(
        TaskDiscoveryRequest(task_ref="t-g", title="Compare", roles=roles, algorithm="greedy"),
        agents,
        requester_agent_id="tester",
        matcher=matcher,
    )
    res_hungarian = run_team_assignment_on_snapshots(
        TaskDiscoveryRequest(task_ref="t-h", title="Compare", roles=roles, algorithm="hungarian"),
        agents,
        requester_agent_id="tester",
        matcher=matcher,
    )

    assert res_greedy.feasible is False
    assert res_hungarian.feasible is True
    assigned = {a.role_name: a.agent_id for a in res_hungarian.assignments}
    assert assigned == {"research_lead": "agt_b", "data_analyst": "agt_a"}


def test_deterministic_ties_and_infeasible_insufficient_candidates() -> None:
    matcher = CapabilityMatcher(use_sentence_transformers=False)
    agents = [
        AgentSnapshot(
            id="agt_2",
            name="agent-two",
            role="Analyst",
            capabilities=("data_analysis",),
            permissions=("task.submit",),
            has_public_key=True,
            is_active=True,
            is_available=True,
            current_workload=0.1,
            trust_score=0.5,
        ),
        AgentSnapshot(
            id="agt_1",
            name="agent-one",
            role="Analyst",
            capabilities=("data_analysis",),
            permissions=("task.submit",),
            has_public_key=True,
            is_active=True,
            is_available=True,
            current_workload=0.1,
            trust_score=0.5,
        ),
    ]

    # Exact tie must deterministically choose agt_1 over agt_2 regardless of input order
    one_role = TaskDiscoveryRequest(
        task_ref="tie-001",
        title="Tie Break",
        roles=[
            TaskRoleRequirement(
                role_name="analyst",
                required_capabilities=["data_analysis"],
                required_permissions=["task.submit"],
            )
        ],
    )
    res_tie = run_team_assignment_on_snapshots(
        one_role, agents, requester_agent_id="tester", matcher=matcher
    )
    assert res_tie.feasible is True
    assert res_tie.assignments[0].agent_id == "agt_1"

    # 3 distinct roles with only 2 agents -> infeasible, no forced match
    three_roles = TaskDiscoveryRequest(
        task_ref="inf-001",
        title="Too Many Roles",
        roles=[
            TaskRoleRequirement(role_name="r1", required_capabilities=["data_analysis"]),
            TaskRoleRequirement(role_name="r2", required_capabilities=["data_analysis"]),
            TaskRoleRequirement(role_name="r3", required_capabilities=["data_analysis"]),
        ],
    )
    res_inf = run_team_assignment_on_snapshots(
        three_roles, agents, requester_agent_id="tester", matcher=matcher
    )
    assert res_inf.feasible is False
    assert res_inf.assignments == []
    assert len(res_inf.unfilled_roles) == 3


def test_unauthorized_discovery_and_assignment_blocked_at_execution(
    client: TestClient, test_db_session: Session
) -> None:
    headers = _provision_owner(test_db_session, "auth-stam-owner")
    legit_keys = AgentKeypair.generate()
    attacker_keys = AgentKeypair.generate()
    limited_keys = AgentKeypair.generate()

    coord = _register_agent(
        client,
        headers,
        legit_keys,
        name="stam-coord",
        capabilities=["orchestration"],
        permissions=["task.discover", "task.assign"],
    )
    limited = _register_agent(
        client,
        headers,
        limited_keys,
        name="stam-limited",
        capabilities=["research"],
        permissions=["agent.ping"],  # no discovery/assign permission
    )

    task = TaskDiscoveryRequest(
        task_ref="task-sec-001",
        title="Protected Discovery",
        roles=[TaskRoleRequirement(role_name="r1", required_capabilities=["research"])],
    )

    # 1. Forged signature rejected at execution time
    forged = attacker_keys.build_signed_envelope(
        sender_id=coord["id"],
        action="task.discover",
        task_ref=task.task_ref,
        payload=serialize_task_payload(task),
        nonce="forged-disc-1",
    )
    assert client.post("/api/v1/discovery/discover", json=forged).status_code == 401

    # 2. Valid signature but missing permission rejected
    no_perm = limited_keys.build_signed_envelope(
        sender_id=limited["id"],
        action="task.discover",
        task_ref=task.task_ref,
        payload=serialize_task_payload(task),
        nonce="noperm-disc-1",
    )
    assert client.post("/api/v1/discovery/discover", json=no_perm).status_code == 403

    # 3. Valid assignment succeeds, replay of exact nonce fails
    valid_assign = legit_keys.build_signed_envelope(
        sender_id=coord["id"],
        action="task.assign",
        task_ref=task.task_ref,
        payload=serialize_task_payload(task),
        nonce="valid-assign-nonce-1",
    )
    r_ok = client.post("/api/v1/discovery/assign", json=valid_assign)
    assert r_ok.status_code == 200
    assert r_ok.json()["feasible"] is True
    assert client.post("/api/v1/discovery/assign", json=valid_assign).status_code == 401

    # 4. Wrong action scope for /assign endpoint (task.discover != task.assign)
    wrong_endpoint = legit_keys.build_signed_envelope(
        sender_id=coord["id"],
        action="task.discover",
        task_ref=task.task_ref,
        payload=serialize_task_payload(task),
        nonce="wrong-action-assign-1",
    )
    assert client.post("/api/v1/discovery/assign", json=wrong_endpoint).status_code == 403

    events = {e.event_type for e in test_db_session.query(AuditLog).all()}
    assert {
        "identity.forged_signature",
        "auth.permission_denied",
        "identity.replay_detected",
        "discovery.team_assigned",
    }.issubset(events)
