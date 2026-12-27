"""Pydantic schemas for STAM (Secure Trust-Aware Agent Matching)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ScoringWeights(BaseModel):
    """Configurable suitability scoring weights (automatically normalized to sum to 1.0)."""

    model_config = ConfigDict(extra="forbid")

    capability: float = Field(default=0.50, ge=0.0, le=10.0)
    trust: float = Field(default=0.25, ge=0.0, le=10.0)
    availability: float = Field(default=0.15, ge=0.0, le=10.0)
    workload: float = Field(default=0.10, ge=0.0, le=10.0)

    def normalized(self) -> dict[str, float]:
        total = self.capability + self.trust + self.availability + self.workload
        if total <= 0.0:
            raise ValueError("At least one scoring weight must be greater than zero")
        return {
            "capability": self.capability / total,
            "trust": self.trust / total,
            "availability": self.availability / total,
            "workload": self.workload / total,
        }


class TaskRoleRequirement(BaseModel):
    """Structured requirements for a single role within a collaborative task."""

    model_config = ConfigDict(extra="forbid")

    role_name: str = Field(..., min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    required_capabilities: list[str] = Field(..., min_length=1)
    required_permissions: list[str] = Field(default_factory=list)
    min_capability_score: float = Field(default=0.0, ge=0.0, le=1.0)
    min_trust_score: float = Field(default=0.0, ge=0.0, le=1.0)
    min_suitability_score: float = Field(default=0.0, ge=0.0, le=1.0)


class TaskDiscoveryRequest(BaseModel):
    """Task specification used for STAM discovery and optimal team assignment."""

    model_config = ConfigDict(extra="forbid")

    task_ref: str = Field(..., min_length=2, max_length=120)
    title: str = Field(..., min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    roles: list[TaskRoleRequirement] = Field(..., min_length=1, max_length=20)
    weights: ScoringWeights | None = None
    exclude_agent_ids: list[str] = Field(default_factory=list)
    top_k: int = Field(default=10, ge=1, le=50)
    algorithm: Literal["hungarian", "greedy"] = "hungarian"


class ScoreBreakdown(BaseModel):
    """Explainable weighted component breakdown for a candidate-role pair."""

    capability_score: float
    trust_score: float
    trust_source: str
    trust_ci_low: float | None = None
    trust_ci_high: float | None = None
    trust_confidence: float | None = None
    availability_score: float
    workload_score: float
    suitability_score: float
    weights_used: dict[str, float]


class CandidateMatch(BaseModel):
    """Eligible candidate scored for a specific task role (secret-free)."""

    agent_id: str
    agent_name: str
    agent_role: str
    capabilities: list[str]
    permissions: list[str]
    is_available: bool
    current_workload: float
    score: ScoreBreakdown
    selection_reason: str


class ExclusionRecord(BaseModel):
    """Explainable reason why an agent was excluded from a role."""

    agent_id: str
    agent_name: str
    role_name: str
    reason: str
    details: str


class RoleDiscoveryResult(BaseModel):
    role_name: str
    required_capabilities: list[str]
    required_permissions: list[str]
    eligible_count: int
    candidates: list[CandidateMatch]
    exclusions: list[ExclusionRecord]


class DiscoveryResponse(BaseModel):
    task_ref: str
    title: str
    requester_agent_id: str
    matcher_backend: str
    matcher_model: str
    matcher_note: str
    trust_policy: str
    weights_used: dict[str, float]
    roles: list[RoleDiscoveryResult]


class RoleAssignment(BaseModel):
    role_name: str
    agent_id: str
    agent_name: str
    agent_role: str
    score: ScoreBreakdown
    selection_reason: str


class TeamAssignmentResponse(BaseModel):
    task_ref: str
    title: str
    requester_agent_id: str
    algorithm: Literal["hungarian", "greedy"]
    feasible: bool
    total_suitability_score: float
    mean_suitability_score: float
    assignments: list[RoleAssignment]
    unfilled_roles: list[str]
    exclusions: list[ExclusionRecord]
    reason: str
    matcher_backend: str
    matcher_model: str
    matcher_note: str
    trust_policy: str
    weights_used: dict[str, float]
