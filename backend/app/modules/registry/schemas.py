"""Pydantic schemas for Agent Registry endpoints."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class AgentCreateRequest(BaseModel):
    """Request to register a new agent. Owner is derived strictly from auth context."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=2, max_length=120)
    role: str = Field(..., min_length=2, max_length=120)
    capabilities: list[str] = Field(default_factory=list)
    permissions: list[str] = Field(default_factory=list)
    public_key_pem: str | None = Field(default=None, max_length=4096)


class AgentUpdateRequest(BaseModel):
    """Partial update for an agent profile (owner-only)."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=2, max_length=120)
    role: str | None = Field(default=None, min_length=2, max_length=120)


class AgentCapabilitiesUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    capabilities: list[str] = Field(default_factory=list)


class AgentPermissionsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    permissions: list[str] = Field(default_factory=list)


class AgentPublicKeyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    public_key_pem: str = Field(..., min_length=32, max_length=4096)


class AgentAvailabilityUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_available: bool
    current_workload: float = Field(..., ge=0.0, le=1.0)


class AgentProfileResponse(BaseModel):
    id: str
    name: str
    owner: str
    owner_id: str | None
    role: str
    capabilities: list[str]
    permissions: list[str]
    public_key_pem: str | None
    key_fingerprint: str | None
    is_active: bool
    is_available: bool
    current_workload: float
    created_at: datetime
    updated_at: datetime
