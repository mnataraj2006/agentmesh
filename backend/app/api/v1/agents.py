"""Agent Registry API endpoints."""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.registry.schemas import (
    AgentAvailabilityUpdateRequest,
    AgentCapabilitiesUpdateRequest,
    AgentCreateRequest,
    AgentPermissionsUpdateRequest,
    AgentProfileResponse,
    AgentPublicKeyRequest,
    AgentUpdateRequest,
)
from app.modules.registry.service import (
    deactivate_agent,
    get_agent_or_404,
    list_agents,
    register_agent,
    register_agent_public_key,
    to_agent_response,
    update_agent,
    update_agent_availability,
    update_agent_capabilities,
    update_agent_permissions,
)
from app.modules.security.owners import OwnerAccount, get_authenticated_owner

router = APIRouter(prefix="/agents", tags=["agents"])


@router.post("", response_model=AgentProfileResponse, status_code=status.HTTP_201_CREATED)
def create_agent(
    req: AgentCreateRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    agent = register_agent(db, owner, req)
    return to_agent_response(agent)


@router.get("", response_model=list[AgentProfileResponse])
def get_all_agents(
    active_only: bool = Query(default=False),
    include_synthetic: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[AgentProfileResponse]:
    """List registered agents (synthetic lab/attack accounts excluded by default)."""
    return [
        to_agent_response(a)
        for a in list_agents(
            db,
            active_only=active_only,
            include_synthetic=include_synthetic,
        )
    ]


@router.get("/{agent_id}", response_model=AgentProfileResponse)
def get_agent(agent_id: str, db: Session = Depends(get_db)) -> AgentProfileResponse:
    return to_agent_response(get_agent_or_404(db, agent_id))


@router.patch("/{agent_id}", response_model=AgentProfileResponse)
def patch_agent(
    agent_id: str,
    req: AgentUpdateRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    return to_agent_response(update_agent(db, owner, agent_id, req))


@router.put("/{agent_id}/capabilities", response_model=AgentProfileResponse)
def put_agent_capabilities(
    agent_id: str,
    req: AgentCapabilitiesUpdateRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    return to_agent_response(update_agent_capabilities(db, owner, agent_id, req.capabilities))


@router.put("/{agent_id}/permissions", response_model=AgentProfileResponse)
def put_agent_permissions(
    agent_id: str,
    req: AgentPermissionsUpdateRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    return to_agent_response(update_agent_permissions(db, owner, agent_id, req.permissions))


@router.put("/{agent_id}/public-key", response_model=AgentProfileResponse)
def put_agent_public_key(
    agent_id: str,
    req: AgentPublicKeyRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    return to_agent_response(register_agent_public_key(db, owner, agent_id, req.public_key_pem))


@router.put("/{agent_id}/availability", response_model=AgentProfileResponse)
def put_agent_availability(
    agent_id: str,
    req: AgentAvailabilityUpdateRequest,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    return to_agent_response(
        update_agent_availability(
            db,
            owner,
            agent_id,
            is_available=req.is_available,
            current_workload=req.current_workload,
        )
    )


@router.post("/{agent_id}/deactivate", response_model=AgentProfileResponse)
def post_deactivate_agent(
    agent_id: str,
    owner: OwnerAccount = Depends(get_authenticated_owner),
    db: Session = Depends(get_db),
) -> AgentProfileResponse:
    return to_agent_response(deactivate_agent(db, owner, agent_id))
