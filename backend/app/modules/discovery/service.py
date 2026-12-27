"""STAM (Secure Trust-Aware Agent Matching) scoring, filtering, and assignment service."""

import json
from dataclasses import dataclass
from typing import Any

import numpy as np
from scipy.optimize import linear_sum_assignment
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.modules.audit.service import record_audit_event
from app.modules.discovery.matcher import CapabilityMatcher, get_capability_matcher
from app.modules.discovery.schemas import (
    CandidateMatch,
    DiscoveryResponse,
    ExclusionRecord,
    RoleAssignment,
    RoleDiscoveryResult,
    ScoreBreakdown,
    ScoringWeights,
    TaskDiscoveryRequest,
    TaskRoleRequirement,
    TeamAssignmentResponse,
)
from app.modules.registry.models import AgentProfile
from app.modules.registry.service import list_agents
from app.modules.trust.service import PRIOR_POLICY_NOTE, get_agent_trust_response

INFEASIBLE_COST = 1e6
TRUST_SOURCE_NEUTRAL = "neutral_phase3_placeholder"
TRUST_POLICY_NOTE = PRIOR_POLICY_NOTE


@dataclass(frozen=True)
class AgentSnapshot:
    """Lightweight secret-free agent snapshot used by both API and benchmarks."""

    id: str
    name: str
    role: str
    capabilities: tuple[str, ...]
    permissions: tuple[str, ...]
    has_public_key: bool
    is_active: bool
    is_available: bool
    current_workload: float
    trust_score: float
    trust_source: str = TRUST_SOURCE_NEUTRAL
    trust_ci_low: float | None = None
    trust_ci_high: float | None = None
    trust_confidence: float | None = None


def snapshot_from_orm(
    agent: AgentProfile,
    *,
    neutral_trust: float,
    db: Session | None = None,
) -> AgentSnapshot:
    trust_score = neutral_trust
    trust_source = TRUST_SOURCE_NEUTRAL
    ci_low: float | None = None
    ci_high: float | None = None
    confidence: float | None = None

    if db is not None:
        trust = get_agent_trust_response(db, agent.id)
        trust_score = trust.posterior_mean
        trust_source = trust.trust_source
        ci_low = trust.ci_low
        ci_high = trust.ci_high
        confidence = trust.confidence

    return AgentSnapshot(
        id=agent.id,
        name=agent.name,
        role=agent.role,
        capabilities=tuple(json.loads(agent.capabilities_json or "[]")),
        permissions=tuple(json.loads(agent.permissions_json or "[]")),
        has_public_key=bool(agent.public_key_pem),
        is_active=agent.is_active,
        is_available=agent.is_available,
        current_workload=max(0.0, min(1.0, float(agent.current_workload))),
        trust_score=trust_score,
        trust_source=trust_source,
        trust_ci_low=ci_low,
        trust_ci_high=ci_high,
        trust_confidence=confidence,
    )


def _resolve_weights(weights: ScoringWeights | None) -> dict[str, float]:
    if weights is None:
        settings = get_settings()
        weights = ScoringWeights(
            capability=settings.stam_weight_capability,
            trust=settings.stam_weight_trust,
            availability=settings.stam_weight_availability,
            workload=settings.stam_weight_workload,
        )
    return weights.normalized()


def evaluate_role_candidates(
    role: TaskRoleRequirement,
    agents: list[AgentSnapshot],
    *,
    matcher: CapabilityMatcher,
    weights: dict[str, float],
    exclude_agent_ids: set[str],
) -> tuple[list[CandidateMatch], list[ExclusionRecord]]:
    """Filter ineligible agents before scoring and return deterministically ranked candidates."""
    eligible: list[CandidateMatch] = []
    exclusions: list[ExclusionRecord] = []
    req_perms = set(role.required_permissions)

    eligible_agents: list[CandidateSnapshot] = []
    for agent in agents:
        # --- Hard eligibility filtering BEFORE scoring ---
        if agent.id in exclude_agent_ids:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="explicitly_excluded",
                    details="Agent ID is listed in exclude_agent_ids.",
                )
            )
            continue

        if not agent.is_active:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="deactivated",
                    details="Agent is deactivated and cannot be assigned tasks.",
                )
            )
            continue

        if not agent.is_available:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="unavailable",
                    details="Agent is currently marked unavailable.",
                )
            )
            continue

        if not agent.has_public_key:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="missing_public_key",
                    details="Agent lacks a registered Ed25519 public key for secure messaging.",
                )
            )
            continue

        missing_perms = sorted(req_perms - set(agent.permissions))
        if missing_perms:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="missing_permissions",
                    details=f"Missing required permissions: {', '.join(missing_perms)}.",
                )
            )
            continue

        if agent.trust_score < role.min_trust_score:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="below_min_trust",
                    details=f"Trust {agent.trust_score:.4f} < required {role.min_trust_score:.4f}.",
                )
            )
            continue

        eligible_agents.append(agent)

    # --- Batched semantic capability scoring (single forward pass per role) ---
    cap_scores = matcher.similarity_batch(
        role.required_capabilities,
        [list(a.capabilities) for a in eligible_agents],
        description=role.description,
    )

    for agent, cap_score in zip(eligible_agents, cap_scores):
        if cap_score < role.min_capability_score:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="below_min_capability",
                    details=f"Capability similarity {cap_score:.4f} < required {role.min_capability_score:.4f}.",
                )
            )
            continue

        avail_score = 1.0 if agent.is_available else 0.0
        workload_score = round(1.0 - agent.current_workload, 6)
        suitability = round(
            weights["capability"] * cap_score
            + weights["trust"] * agent.trust_score
            + weights["availability"] * avail_score
            + weights["workload"] * workload_score,
            6,
        )

        if suitability < role.min_suitability_score:
            exclusions.append(
                ExclusionRecord(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    role_name=role.role_name,
                    reason="below_min_suitability",
                    details=f"Suitability {suitability:.4f} < required {role.min_suitability_score:.4f}.",
                )
            )
            continue

        breakdown = ScoreBreakdown(
            capability_score=cap_score,
            trust_score=round(agent.trust_score, 6),
            trust_source=agent.trust_source,
            trust_ci_low=agent.trust_ci_low,
            trust_ci_high=agent.trust_ci_high,
            trust_confidence=agent.trust_confidence,
            availability_score=avail_score,
            workload_score=workload_score,
            suitability_score=suitability,
            weights_used=weights,
        )
        reason = (
            f"Eligible for '{role.role_name}': capability={cap_score:.3f}, "
            f"trust={agent.trust_score:.3f} ({agent.trust_source}), availability={avail_score:.1f}, "
            f"workload_headroom={workload_score:.3f} -> suitability={suitability:.3f}."
        )
        eligible.append(
            CandidateMatch(
                agent_id=agent.id,
                agent_name=agent.name,
                agent_role=agent.role,
                capabilities=list(agent.capabilities),
                permissions=list(agent.permissions),
                is_available=agent.is_available,
                current_workload=agent.current_workload,
                score=breakdown,
                selection_reason=reason,
            )
        )

    # Deterministic tie-breaking: suitability desc, capability desc, workload asc, agent_id asc
    eligible.sort(
        key=lambda c: (
            -c.score.suitability_score,
            -c.score.capability_score,
            c.current_workload,
            c.agent_id,
        )
    )
    return eligible, exclusions


def solve_hungarian_assignment(
    roles: list[TaskRoleRequirement],
    role_candidates: list[list[CandidateMatch]],
    agents: list[AgentSnapshot],
) -> tuple[bool, list[RoleAssignment], list[str], str]:
    """Optimal distinct-agent team assignment using scipy.optimize.linear_sum_assignment."""
    num_roles = len(roles)
    num_agents = len(agents)
    agent_idx_by_id = {a.id: idx for idx, a in enumerate(agents)}

    if num_agents < num_roles:
        unfilled = [r.role_name for r in roles]
        return (
            False,
            [],
            unfilled,
            f"Infeasible: {num_roles} distinct role(s) requested, but only {num_agents} agent(s) exist.",
        )

    # Build deterministic tie-breaking order across agents (workload asc, id asc)
    sorted_tie_order = {
        a.id: idx
        for idx, a in enumerate(sorted(agents, key=lambda x: (x.current_workload, x.id)))
    }
    tie_eps = 1e-9

    cost_matrix = np.full((num_roles, num_agents), INFEASIBLE_COST, dtype=np.float64)
    lookup: dict[tuple[int, int], CandidateMatch] = {}

    for r_idx, candidates in enumerate(role_candidates):
        for cand in candidates:
            a_idx = agent_idx_by_id[cand.agent_id]
            # Minimize negative suitability with deterministic tiny tie-breaker
            tie_penalty = (
                (1.0 - cand.score.capability_score) * 1e-7
                + sorted_tie_order[cand.agent_id] * tie_eps
            )
            cost_matrix[r_idx, a_idx] = -cand.score.suitability_score + tie_penalty
            lookup[(r_idx, a_idx)] = cand

    row_ind, col_ind = linear_sum_assignment(cost_matrix)

    assignments: list[RoleAssignment] = []
    unfilled_roles: list[str] = []
    for r_idx, a_idx in zip(row_ind, col_ind, strict=True):
        if cost_matrix[r_idx, a_idx] >= INFEASIBLE_COST / 2 or (r_idx, a_idx) not in lookup:
            unfilled_roles.append(roles[r_idx].role_name)
            continue
        cand = lookup[(r_idx, a_idx)]
        assignments.append(
            RoleAssignment(
                role_name=roles[r_idx].role_name,
                agent_id=cand.agent_id,
                agent_name=cand.agent_name,
                agent_role=cand.agent_role,
                score=cand.score,
                selection_reason=f"Optimal Hungarian match. {cand.selection_reason}",
            )
        )

    if unfilled_roles:
        return (
            False,
            [],
            unfilled_roles,
            f"Infeasible: no distinct eligible assignment covers role(s): {', '.join(unfilled_roles)}.",
        )

    return (
        True,
        assignments,
        [],
        "Optimal distinct-agent team assigned via scipy.optimize.linear_sum_assignment.",
    )


def solve_greedy_assignment(
    roles: list[TaskRoleRequirement],
    role_candidates: list[list[CandidateMatch]],
) -> tuple[bool, list[RoleAssignment], list[str], str]:
    """Greedy baseline: assigns roles sequentially to the highest-scoring unused eligible agent."""
    used: set[str] = set()
    assignments: list[RoleAssignment] = []
    unfilled_roles: list[str] = []

    for role, candidates in zip(roles, role_candidates, strict=True):
        picked: CandidateMatch | None = None
        for cand in candidates:
            if cand.agent_id not in used:
                picked = cand
                break
        if picked is None:
            unfilled_roles.append(role.role_name)
            continue
        used.add(picked.agent_id)
        assignments.append(
            RoleAssignment(
                role_name=role.role_name,
                agent_id=picked.agent_id,
                agent_name=picked.agent_name,
                agent_role=picked.agent_role,
                score=picked.score,
                selection_reason=f"Greedy baseline match. {picked.selection_reason}",
            )
        )

    if unfilled_roles:
        return (
            False,
            [],
            unfilled_roles,
            f"Infeasible under greedy assignment for role(s): {', '.join(unfilled_roles)}.",
        )
    return True, assignments, [], "Distinct-agent team assigned via greedy baseline."


def run_discovery_on_snapshots(
    req: TaskDiscoveryRequest,
    agents: list[AgentSnapshot],
    *,
    requester_agent_id: str,
    matcher: CapabilityMatcher,
) -> DiscoveryResponse:
    weights = _resolve_weights(req.weights)
    excluded = set(req.exclude_agent_ids)
    role_results: list[RoleDiscoveryResult] = []

    for role in req.roles:
        candidates, exclusions = evaluate_role_candidates(
            role,
            agents,
            matcher=matcher,
            weights=weights,
            exclude_agent_ids=excluded,
        )
        role_results.append(
            RoleDiscoveryResult(
                role_name=role.role_name,
                required_capabilities=role.required_capabilities,
                required_permissions=role.required_permissions,
                eligible_count=len(candidates),
                candidates=candidates[: req.top_k],
                exclusions=exclusions,
            )
        )

    return DiscoveryResponse(
        task_ref=req.task_ref,
        title=req.title,
        requester_agent_id=requester_agent_id,
        matcher_backend=matcher.backend,
        matcher_model=matcher.model_name if matcher.backend == "sentence_transformers" else "lexical-tf-cosine-v1",
        matcher_note=matcher.note,
        trust_policy=TRUST_POLICY_NOTE,
        weights_used=weights,
        roles=role_results,
    )


def run_team_assignment_on_snapshots(
    req: TaskDiscoveryRequest,
    agents: list[AgentSnapshot],
    *,
    requester_agent_id: str,
    matcher: CapabilityMatcher,
) -> TeamAssignmentResponse:
    weights = _resolve_weights(req.weights)
    excluded = set(req.exclude_agent_ids)

    all_candidates: list[list[CandidateMatch]] = []
    all_exclusions: list[ExclusionRecord] = []
    for role in req.roles:
        candidates, exclusions = evaluate_role_candidates(
            role,
            agents,
            matcher=matcher,
            weights=weights,
            exclude_agent_ids=excluded,
        )
        all_candidates.append(candidates)
        all_exclusions.extend(exclusions)

    if req.algorithm == "greedy":
        feasible, assignments, unfilled, reason = solve_greedy_assignment(req.roles, all_candidates)
    else:
        feasible, assignments, unfilled, reason = solve_hungarian_assignment(req.roles, all_candidates, agents)

    total_score = round(sum(a.score.suitability_score for a in assignments), 6) if feasible else 0.0
    mean_score = round(total_score / len(assignments), 6) if feasible and assignments else 0.0

    return TeamAssignmentResponse(
        task_ref=req.task_ref,
        title=req.title,
        requester_agent_id=requester_agent_id,
        algorithm=req.algorithm,
        feasible=feasible,
        total_suitability_score=total_score,
        mean_suitability_score=mean_score,
        assignments=assignments,
        unfilled_roles=unfilled,
        exclusions=all_exclusions,
        reason=reason,
        matcher_backend=matcher.backend,
        matcher_model=matcher.model_name if matcher.backend == "sentence_transformers" else "lexical-tf-cosine-v1",
        matcher_note=matcher.note,
        trust_policy=TRUST_POLICY_NOTE,
        weights_used=weights,
    )


def discover_candidates(
    db: Session,
    req: TaskDiscoveryRequest,
    *,
    requester_agent_id: str,
    matcher: CapabilityMatcher | None = None,
) -> DiscoveryResponse:
    settings = get_settings()
    active_matcher = matcher or get_capability_matcher()
    orm_agents = list_agents(db, active_only=False)
    snapshots = [
        snapshot_from_orm(a, neutral_trust=settings.stam_neutral_trust_score, db=db)
        for a in orm_agents
    ]
    response = run_discovery_on_snapshots(
        req,
        snapshots,
        requester_agent_id=requester_agent_id,
        matcher=active_matcher,
    )
    record_audit_event(
        db,
        actor_id=requester_agent_id,
        event_type="discovery.executed",
        target_id=req.task_ref,
        reason="Authenticated agent executed STAM capability discovery",
        metadata={
            "roles": [r.role_name for r in req.roles],
            "matcher_backend": response.matcher_backend,
            "eligible_counts": {r.role_name: r.eligible_count for r in response.roles},
        },
    )
    return response


def assign_team(
    db: Session,
    req: TaskDiscoveryRequest,
    *,
    requester_agent_id: str,
    matcher: CapabilityMatcher | None = None,
) -> TeamAssignmentResponse:
    settings = get_settings()
    active_matcher = matcher or get_capability_matcher()
    orm_agents = list_agents(db, active_only=False)
    snapshots = [
        snapshot_from_orm(a, neutral_trust=settings.stam_neutral_trust_score, db=db)
        for a in orm_agents
    ]
    response = run_team_assignment_on_snapshots(
        req,
        snapshots,
        requester_agent_id=requester_agent_id,
        matcher=active_matcher,
    )
    record_audit_event(
        db,
        actor_id=requester_agent_id,
        event_type="discovery.team_assigned" if response.feasible else "discovery.infeasible",
        target_id=req.task_ref,
        reason=response.reason,
        metadata={
            "algorithm": response.algorithm,
            "feasible": response.feasible,
            "total_suitability_score": response.total_suitability_score,
            "assigned_agents": {a.role_name: a.agent_id for a in response.assignments},
            "unfilled_roles": response.unfilled_roles,
            "matcher_backend": response.matcher_backend,
        },
    )
    return response


def serialize_task_payload(req: TaskDiscoveryRequest) -> dict[str, Any]:
    """Helper used by clients/tests to embed the canonical task request inside envelope.payload."""
    return req.model_dump(mode="json")
