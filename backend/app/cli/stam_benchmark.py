"""Reproducible benchmark comparing STAM Hungarian assignment vs Greedy baseline.

Usage (from backend/):
  python -m app.cli.stam_benchmark --trials 100 --agents 20 --roles 4 --seed 42
"""

import argparse
import json
import random
import statistics
import time

from app.modules.discovery.matcher import CapabilityMatcher
from app.modules.discovery.schemas import TaskDiscoveryRequest, TaskRoleRequirement
from app.modules.discovery.service import (
    AgentSnapshot,
    run_team_assignment_on_snapshots,
)

CAPABILITY_POOL = (
    "web_research",
    "citation_check",
    "summarization",
    "data_analysis",
    "fact_verification",
    "statistical_modeling",
    "quality_review",
    "policy_audit",
    "security_review",
    "code_audit",
    "report_writing",
    "sql_querying",
)

PERMISSION_POOL = (
    "agent.ping",
    "task.discover",
    "task.assign",
    "task.request",
    "task.accept",
    "task.submit",
    "task.verify",
    "review.submit",
)


def _generate_synthetic_agents(rng: random.Random, count: int) -> list[AgentSnapshot]:
    agents: list[AgentSnapshot] = []
    for i in range(count):
        cap_count = rng.randint(2, 4)
        caps = tuple(rng.sample(CAPABILITY_POOL, cap_count))
        # Ensure most agents have core permissions so feasibility tests assignment quality
        perms = tuple(rng.sample(PERMISSION_POOL, rng.randint(5, len(PERMISSION_POOL))))
        agents.append(
            AgentSnapshot(
                id=f"agt_syn_{i:03d}",
                name=f"synthetic-agent-{i:03d}",
                role="Specialist",
                capabilities=caps,
                permissions=perms,
                has_public_key=True,
                is_active=rng.random() > 0.05,
                is_available=rng.random() > 0.10,
                current_workload=round(rng.uniform(0.0, 0.85), 3),
                trust_score=0.5,  # Neutral trust (Phase 3 policy)
            )
        )
    return agents


def _generate_synthetic_task(rng: random.Random, trial_idx: int, num_roles: int) -> TaskDiscoveryRequest:
    roles: list[TaskRoleRequirement] = []
    for r in range(num_roles):
        req_caps = rng.sample(CAPABILITY_POOL, rng.randint(2, 3))
        req_perms = ["task.submit"] if rng.random() < 0.7 else ["task.verify"]
        roles.append(
            TaskRoleRequirement(
                role_name=f"role_{r + 1}",
                required_capabilities=req_caps,
                required_permissions=req_perms,
                min_capability_score=0.10,
            )
        )
    return TaskDiscoveryRequest(
        task_ref=f"bench-{trial_idx:04d}",
        title=f"Benchmark Task {trial_idx}",
        roles=roles,
    )


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, int(round((pct / 100.0) * (len(ordered) - 1))))
    return ordered[idx]


def run_benchmark(*, trials: int, num_agents: int, num_roles: int, seed: int) -> dict:
    rng = random.Random(seed)
    matcher = CapabilityMatcher(use_sentence_transformers=True)

    hungarian_latencies_ms: list[float] = []
    greedy_latencies_ms: list[float] = []
    hungarian_scores: list[float] = []
    greedy_scores: list[float] = []

    hungarian_feasible = 0
    greedy_feasible = 0
    both_feasible = 0
    hungarian_wins_score = 0
    hungarian_wins_feasibility = 0
    ties = 0
    greedy_wins_score = 0
    score_gaps: list[float] = []

    for trial_idx in range(trials):
        agents = _generate_synthetic_agents(rng, num_agents)
        base_task = _generate_synthetic_task(rng, trial_idx, num_roles)

        req_h = base_task.model_copy(update={"algorithm": "hungarian"})
        t0 = time.perf_counter()
        res_h = run_team_assignment_on_snapshots(
            req_h, agents, requester_agent_id="benchmark", matcher=matcher
        )
        hungarian_latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        req_g = base_task.model_copy(update={"algorithm": "greedy"})
        t1 = time.perf_counter()
        res_g = run_team_assignment_on_snapshots(
            req_g, agents, requester_agent_id="benchmark", matcher=matcher
        )
        greedy_latencies_ms.append((time.perf_counter() - t1) * 1000.0)

        if res_h.feasible:
            hungarian_feasible += 1
        if res_g.feasible:
            greedy_feasible += 1

        if res_h.feasible and not res_g.feasible:
            hungarian_wins_feasibility += 1
        elif res_h.feasible and res_g.feasible:
            both_feasible += 1
            hungarian_scores.append(res_h.total_suitability_score)
            greedy_scores.append(res_g.total_suitability_score)
            gap = res_h.total_suitability_score - res_g.total_suitability_score
            score_gaps.append(gap)
            if gap > 1e-6:
                hungarian_wins_score += 1
            elif gap < -1e-6:
                greedy_wins_score += 1
            else:
                ties += 1

    return {
        "config": {
            "trials": trials,
            "agents_per_trial": num_agents,
            "roles_per_task": num_roles,
            "seed": seed,
            "matcher_backend": matcher.backend,
        },
        "hungarian": {
            "feasible_trials": hungarian_feasible,
            "feasibility_rate": round(hungarian_feasible / trials, 4),
            "mean_total_suitability_both_feasible": round(statistics.mean(hungarian_scores), 5) if hungarian_scores else 0.0,
            "mean_latency_ms": round(statistics.mean(hungarian_latencies_ms), 3),
            "p95_latency_ms": round(_percentile(hungarian_latencies_ms, 95), 3),
        },
        "greedy": {
            "feasible_trials": greedy_feasible,
            "feasibility_rate": round(greedy_feasible / trials, 4),
            "mean_total_suitability_both_feasible": round(statistics.mean(greedy_scores), 5) if greedy_scores else 0.0,
            "mean_latency_ms": round(statistics.mean(greedy_latencies_ms), 3),
            "p95_latency_ms": round(_percentile(greedy_latencies_ms, 95), 3),
        },
        "comparison": {
            "both_feasible_trials": both_feasible,
            "hungarian_wins_score": hungarian_wins_score,
            "hungarian_wins_feasibility": hungarian_wins_feasibility,
            "ties": ties,
            "greedy_wins_score": greedy_wins_score,
            "mean_score_advantage_hungarian": round(statistics.mean(score_gaps), 6) if score_gaps else 0.0,
            "max_score_advantage_hungarian": round(max(score_gaps), 6) if score_gaps else 0.0,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark STAM Hungarian vs Greedy assignment")
    parser.add_argument("--trials", type=int, default=100)
    parser.add_argument("--agents", type=int, default=20)
    parser.add_argument("--roles", type=int, default=4)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    result = run_benchmark(
        trials=args.trials,
        num_agents=args.agents,
        num_roles=args.roles,
        seed=args.seed,
    )
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
