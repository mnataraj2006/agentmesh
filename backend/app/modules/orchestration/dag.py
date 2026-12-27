"""DAG topological sorter with cycle detection and asyncio wave execution."""

import asyncio
from collections import defaultdict, deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from app.core.errors import AppError


@dataclass(frozen=True)
class DagNode:
    task_key: str
    depends_on: tuple[str, ...]
    timeout_seconds: float = 60.0


def topological_levels(nodes: list[DagNode]) -> list[list[str]]:
    """Return execution waves via Kahn's algorithm; raises AppError on cycles or missing deps."""
    keys = [n.task_key for n in nodes]
    if len(keys) != len(set(keys)):
        raise AppError("Duplicate task_key found in workflow DAG", code="duplicate_task_key")

    node_set = set(keys)
    in_degree: dict[str, int] = {k: 0 for k in keys}
    dependents: dict[str, list[str]] = defaultdict(list)

    for node in nodes:
        for dep in node.depends_on:
            if dep == node.task_key:
                raise AppError(
                    f"Task '{node.task_key}' cannot depend on itself",
                    code="dag_cycle_detected",
                    details={"cycle_nodes": [node.task_key]},
                )
            if dep not in node_set:
                raise AppError(
                    f"Task '{node.task_key}' references unknown dependency '{dep}'",
                    code="unknown_dependency",
                    details={"task_key": node.task_key, "missing_dependency": dep},
                )
            dependents[dep].append(node.task_key)
            in_degree[node.task_key] += 1

    # Stable ordering within each wave using sorted keys.
    ready = deque(sorted(k for k, deg in in_degree.items() if deg == 0))
    levels: list[list[str]] = []
    visited = 0

    while ready:
        wave = sorted(ready)
        ready.clear()
        levels.append(wave)
        visited += len(wave)
        next_ready: list[str] = []
        for task_key in wave:
            for child in dependents[task_key]:
                in_degree[child] -= 1
                if in_degree[child] == 0:
                    next_ready.append(child)
        for child in sorted(next_ready):
            ready.append(child)

    if visited != len(nodes):
        remaining = sorted(k for k, deg in in_degree.items() if deg > 0)
        raise AppError(
            "Workflow task graph contains a dependency cycle",
            code="dag_cycle_detected",
            details={"cycle_nodes": remaining},
        )

    return levels


async def execute_dag_waves(
    nodes: list[DagNode],
    runner: Callable[[str, dict[str, Any]], Awaitable[dict[str, Any]]],
    *,
    is_cancelled: Callable[[], bool] | None = None,
    on_timeout: Callable[[str, float], Awaitable[None]] | None = None,
) -> dict[str, Any]:
    """Execute independent DAG tasks concurrently in waves with per-task timeouts and cancellation."""
    levels = topological_levels(nodes)
    node_map = {n.task_key: n for n in nodes}
    results: dict[str, dict[str, Any]] = {}
    timed_out: list[str] = []
    cancelled = False

    for wave in levels:
        if is_cancelled and is_cancelled():
            cancelled = True
            break

        async def _run_one(key: str) -> tuple[str, dict[str, Any] | None, bool]:
            node = node_map[key]
            dep_outputs = {dep: results[dep] for dep in node.depends_on if dep in results}
            try:
                out = await asyncio.wait_for(runner(key, dep_outputs), timeout=node.timeout_seconds)
                return key, out, False
            except TimeoutError:
                if on_timeout is not None:
                    await on_timeout(key, node.timeout_seconds)
                return key, None, True

        wave_outcomes = await asyncio.gather(*(_run_one(key) for key in wave))
        for key, out, did_timeout in wave_outcomes:
            if did_timeout:
                timed_out.append(key)
            elif out is not None:
                results[key] = out

        if timed_out:
            break

    return {
        "levels": levels,
        "results": results,
        "timed_out": timed_out,
        "cancelled": cancelled,
    }
