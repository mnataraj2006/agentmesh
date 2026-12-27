"""Agent Registry domain service enforcing owner binding and audit logging."""

import json
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, ConflictError, ForbiddenError, NotFoundError
from app.modules.audit.service import record_audit_event
from app.modules.identity.crypto import public_key_fingerprint, validate_ed25519_public_key_pem
from app.modules.registry.models import AgentProfile
from app.modules.registry.schemas import AgentCreateRequest, AgentProfileResponse, AgentUpdateRequest
from app.modules.security.owners import OwnerAccount


def _normalize_string_list(values: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values:
        item = raw.strip()
        if not item:
            continue
        if item not in seen:
            seen.add(item)
            cleaned.append(item)
    return cleaned


def to_agent_response(agent: AgentProfile) -> AgentProfileResponse:
    fingerprint = None
    if agent.public_key_pem:
        fingerprint = public_key_fingerprint(agent.public_key_pem)
    return AgentProfileResponse(
        id=agent.id,
        name=agent.name,
        owner=agent.owner,
        owner_id=agent.owner_id,
        role=agent.role,
        capabilities=json.loads(agent.capabilities_json or "[]"),
        permissions=json.loads(agent.permissions_json or "[]"),
        public_key_pem=agent.public_key_pem,
        key_fingerprint=fingerprint,
        is_active=agent.is_active,
        is_available=agent.is_available,
        current_workload=agent.current_workload,
        created_at=agent.created_at,
        updated_at=agent.updated_at,
    )


def get_agent_or_404(db: Session, agent_id: str) -> AgentProfile:
    agent = db.get(AgentProfile, agent_id)
    if agent is None:
        raise NotFoundError(f"Agent '{agent_id}' not found")
    return agent


def assert_owner_controls_agent(
    db: Session,
    owner: OwnerAccount,
    agent: AgentProfile,
    *,
    action: str,
) -> None:
    if agent.owner_id != owner.id:
        record_audit_event(
            db,
            actor_id=owner.id,
            event_type="auth.forbidden_owner",
            target_id=agent.id,
            reason=f"Owner '{owner.id}' attempted '{action}' on agent owned by '{agent.owner_id}'",
            metadata={"action": action},
        )
        raise ForbiddenError("Only the authenticated owner of this agent may perform this action")


def assert_agent_active(
    db: Session,
    agent: AgentProfile,
    *,
    actor_id: str,
    action: str,
) -> None:
    if not agent.is_active:
        record_audit_event(
            db,
            actor_id=actor_id,
            event_type="agent.deactivated_rejected",
            target_id=agent.id,
            reason=f"Rejected '{action}' because agent is deactivated",
            metadata={"action": action},
        )
        raise ForbiddenError(f"Agent '{agent.id}' is deactivated")


def register_agent(
    db: Session,
    owner: OwnerAccount,
    req: AgentCreateRequest,
) -> AgentProfile:
    existing = db.scalar(select(AgentProfile).where(AgentProfile.name == req.name))
    if existing is not None:
        raise ConflictError(f"Agent name '{req.name}' is already registered")

    normalized_pem: str | None = None
    if req.public_key_pem:
        normalized_pem = validate_ed25519_public_key_pem(req.public_key_pem)

    capabilities = _normalize_string_list(req.capabilities)
    permissions = _normalize_string_list(req.permissions)

    agent = AgentProfile(
        id=f"agt_{uuid.uuid4().hex[:16]}",
        name=req.name.strip(),
        owner=owner.name,
        owner_id=owner.id,
        role=req.role.strip(),
        capabilities_json=json.dumps(capabilities),
        permissions_json=json.dumps(permissions),
        public_key_pem=normalized_pem,
        is_active=True,
    )
    db.add(agent)
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="agent.registered",
        target_id=agent.id,
        reason="Registered new agent bound to authenticated owner",
        metadata={
            "name": agent.name,
            "role": agent.role,
            "capabilities": capabilities,
            "permissions": permissions,
            "has_public_key": normalized_pem is not None,
        },
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent


SYNTHETIC_NAME_PREFIXES: tuple[str, ...] = ("lab-",)


def list_agents(
    db: Session,
    *,
    active_only: bool = False,
    include_synthetic: bool = True,
) -> list[AgentProfile]:
    stmt = select(AgentProfile)
    if active_only:
        stmt = stmt.where(AgentProfile.is_active.is_(True))
    stmt = stmt.order_by(AgentProfile.created_at.asc())
    agents = list(db.scalars(stmt).all())
    if not include_synthetic:
        agents = [
            a for a in agents if not a.name.startswith(SYNTHETIC_NAME_PREFIXES)
        ]
    return agents


def update_agent(
    db: Session,
    owner: OwnerAccount,
    agent_id: str,
    req: AgentUpdateRequest,
) -> AgentProfile:
    agent = get_agent_or_404(db, agent_id)
    assert_owner_controls_agent(db, owner, agent, action="agent.update")
    assert_agent_active(db, agent, actor_id=owner.id, action="agent.update")

    changes: dict[str, str] = {}
    if req.name is not None and req.name.strip() != agent.name:
        dup = db.scalar(select(AgentProfile).where(AgentProfile.name == req.name.strip()))
        if dup is not None and dup.id != agent.id:
            raise ConflictError(f"Agent name '{req.name.strip()}' is already registered")
        agent.name = req.name.strip()
        changes["name"] = agent.name
    if req.role is not None and req.role.strip() != agent.role:
        agent.role = req.role.strip()
        changes["role"] = agent.role

    if not changes:
        raise AppError("No valid fields provided for update", code="empty_update")

    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="agent.updated",
        target_id=agent.id,
        reason="Owner updated agent profile",
        metadata={"changes": changes},
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent


def update_agent_capabilities(
    db: Session,
    owner: OwnerAccount,
    agent_id: str,
    capabilities: list[str],
) -> AgentProfile:
    agent = get_agent_or_404(db, agent_id)
    assert_owner_controls_agent(db, owner, agent, action="agent.capabilities.update")
    assert_agent_active(db, agent, actor_id=owner.id, action="agent.capabilities.update")

    normalized = _normalize_string_list(capabilities)
    agent.capabilities_json = json.dumps(normalized)
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="agent.capabilities_updated",
        target_id=agent.id,
        reason="Owner updated agent capabilities",
        metadata={"capabilities": normalized},
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent


def update_agent_permissions(
    db: Session,
    owner: OwnerAccount,
    agent_id: str,
    permissions: list[str],
) -> AgentProfile:
    agent = get_agent_or_404(db, agent_id)
    assert_owner_controls_agent(db, owner, agent, action="agent.permissions.update")
    assert_agent_active(db, agent, actor_id=owner.id, action="agent.permissions.update")

    normalized = _normalize_string_list(permissions)
    agent.permissions_json = json.dumps(normalized)
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="agent.permissions_updated",
        target_id=agent.id,
        reason="Owner updated agent permissions",
        metadata={"permissions": normalized},
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent


def register_agent_public_key(
    db: Session,
    owner: OwnerAccount,
    agent_id: str,
    public_key_pem: str,
) -> AgentProfile:
    agent = get_agent_or_404(db, agent_id)
    assert_owner_controls_agent(db, owner, agent, action="identity.public_key.register")
    assert_agent_active(db, agent, actor_id=owner.id, action="identity.public_key.register")

    normalized_pem = validate_ed25519_public_key_pem(public_key_pem)
    agent.public_key_pem = normalized_pem
    fingerprint = public_key_fingerprint(normalized_pem)
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="identity.public_key_registered",
        target_id=agent.id,
        reason="Owner registered Ed25519 public key for agent",
        metadata={"key_fingerprint": fingerprint},
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent


def update_agent_availability(
    db: Session,
    owner: OwnerAccount,
    agent_id: str,
    *,
    is_available: bool,
    current_workload: float,
) -> AgentProfile:
    agent = get_agent_or_404(db, agent_id)
    assert_owner_controls_agent(db, owner, agent, action="agent.availability.update")
    assert_agent_active(db, agent, actor_id=owner.id, action="agent.availability.update")

    agent.is_available = is_available
    agent.current_workload = round(min(max(current_workload, 0.0), 1.0), 4)
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="agent.availability_updated",
        target_id=agent.id,
        reason="Owner updated agent availability and workload",
        metadata={
            "is_available": agent.is_available,
            "current_workload": agent.current_workload,
        },
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent


def deactivate_agent(
    db: Session,
    owner: OwnerAccount,
    agent_id: str,
    *,
    reason: str = "Deactivated by owner",
) -> AgentProfile:
    agent = get_agent_or_404(db, agent_id)
    assert_owner_controls_agent(db, owner, agent, action="agent.deactivate")
    if not agent.is_active:
        raise ConflictError(f"Agent '{agent.id}' is already deactivated")

    agent.is_active = False
    record_audit_event(
        db,
        actor_id=owner.id,
        event_type="agent.deactivated",
        target_id=agent.id,
        reason=reason,
        commit=False,
    )
    db.commit()
    db.refresh(agent)
    return agent
