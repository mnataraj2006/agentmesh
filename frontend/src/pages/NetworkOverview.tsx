import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Background,
  Controls,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { EmptyState, MetricTile, Panel, StatusBadge } from "../components/ui";

export function NetworkOverview() {
  const { apiKey, isAuthenticated, clearApiKey } = useAuth();
  const [graphLimit, setGraphLimit] = useState<number>(14);

  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: api.listAgents,
    refetchInterval: 10000,
  });

  const workflowsQ = useQuery({
    queryKey: ["workflows", apiKey],
    queryFn: () => api.listWorkflows(apiKey),
    enabled: isAuthenticated,
    refetchInterval: 10000,
  });

  const attacksQ = useQuery({
    queryKey: ["attacks", apiKey],
    queryFn: () => api.listAttacks(apiKey),
    enabled: isAuthenticated,
  });

  const auditQ = useQuery({
    queryKey: ["audit-recent", apiKey],
    queryFn: () => api.listAuditEvents(apiKey, { limit: 12 }),
    enabled: isAuthenticated,
    refetchInterval: 10000,
  });

  useEffect(() => {
    const errors = [workflowsQ.error, attacksQ.error, auditQ.error];
    if (errors.some((e) => e instanceof ApiError && e.status === 401)) {
      clearApiKey("Owner session rejected (401 Unauthorized). Please reconnect.");
    }
  }, [workflowsQ.error, attacksQ.error, auditQ.error, clearApiKey]);

  const agents = agentsQ.data ?? [];
  const activeAgents = agents.filter((a) => a.is_active);
  const availableAgents = activeAgents.filter((a) => a.is_available);

  const { nodes, edges } = useMemo(() => {
    const shown = graphLimit === 0 ? agents : agents.slice(0, graphLimit);
    const ownerIds = Array.from(new Set(shown.map((a) => a.owner_id ?? a.owner)));
    const nextNodes: Node[] = [];
    const nextEdges: Edge[] = [];

    ownerIds.forEach((oid, idx) => {
      nextNodes.push({
        id: `owner-${oid}`,
        position: { x: 40, y: 40 + idx * 110 },
        data: { label: `Owner: ${oid.slice(0, 14)}` },
        style: {
          background: "#161a21",
          color: "#93c5fd",
          border: "1px solid #3b82f655",
          borderRadius: 6,
          fontSize: 11,
          fontFamily: "IBM Plex Mono, monospace",
          padding: "6px 10px",
          width: 185,
        },
      });
    });

    shown.forEach((agent, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const borderColor = !agent.is_active
        ? "#ef444466"
        : agent.is_available
          ? "#10b98166"
          : "#f59e0b66";
      nextNodes.push({
        id: agent.id,
        position: { x: 300 + col * 240, y: 20 + row * 72 },
        data: {
          label: `${agent.name} (${agent.role}) · W:${Math.round(agent.current_workload * 100)}%`,
        },
        style: {
          background: "#111419",
          color: agent.is_active ? "#e5e7eb" : "#6b7280",
          border: `1px solid ${borderColor}`,
          borderRadius: 6,
          fontSize: 11,
          fontFamily: "IBM Plex Sans, sans-serif",
          padding: "6px 10px",
          width: 220,
        },
      });
      nextEdges.push({
        id: `e-${agent.owner_id ?? agent.owner}-${agent.id}`,
        source: `owner-${agent.owner_id ?? agent.owner}`,
        target: agent.id,
        style: { stroke: "#2c3340", strokeWidth: 1.2 },
      });
    });

    return { nodes: nextNodes, edges: nextEdges };
  }, [agents, graphLimit]);

  const workflows = workflowsQ.data ?? [];
  const attacks = attacksQ.data ?? [];
  const passedAttacks = attacks.filter((a) => a.passed).length;

  const metricState = (
    q: { isLoading: boolean; isError: boolean },
    value: string | number,
    needsAuth = false
  ): string | number => {
    if (needsAuth && !isAuthenticated) return "—";
    if (q.isLoading) return "…";
    if (q.isError) return "ERR";
    return value;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Network Overview
          </h1>
          <p className="text-xs text-[#9ca3af]">
            Live owner-to-agent topology, workflow execution counts, and security posture.
          </p>
        </div>
        <StatusBadge tone={agentsQ.isError ? "crit" : agents.length > 0 ? "ok" : "neutral"}>
          {agentsQ.isLoading
            ? "loading registry..."
            : agentsQ.isError
              ? "registry error"
              : `${agents.length} registered`}
        </StatusBadge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          label="Active Agents"
          value={metricState(agentsQ, activeAgents.length)}
          sub={
            agentsQ.isLoading
              ? "Fetching registry..."
              : agentsQ.isError
                ? agentsQ.error instanceof Error
                  ? agentsQ.error.message
                  : "API error"
                : `${availableAgents.length} available for STAM`
          }
        />
        <MetricTile
          label="Workflows (Owner)"
          value={metricState(workflowsQ, workflows.length, true)}
          sub={
            !isAuthenticated
              ? "Connect owner key"
              : workflowsQ.isLoading
                ? "Loading workflows..."
                : workflowsQ.isError
                  ? "Failed to load workflows"
                  : `${workflows.filter((w) => w.status === "completed").length} completed`
          }
        />
        <MetricTile
          label="Attack Runs"
          value={metricState(attacksQ, `${passedAttacks}/${attacks.length}`, true)}
          sub={
            !isAuthenticated
              ? "Connect owner key"
              : attacksQ.isLoading
                ? "Loading attack runs..."
                : attacksQ.isError
                  ? "Failed to load attack runs"
                  : "passed defenses"
          }
        />
        <MetricTile
          label="Recent Audit Events"
          value={metricState(auditQ, auditQ.data?.length ?? 0, true)}
          sub={
            !isAuthenticated
              ? "Connect owner key"
              : auditQ.isLoading
                ? "Loading audit log..."
                : auditQ.isError
                  ? "Failed to load audit log"
                  : "append-only log"
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel
          title="Agent Topology (Live Registry)"
          className="lg:col-span-2"
          actions={
            <label className="flex items-center gap-1.5 text-[10px] text-[#9ca3af]">
              Show
              <select
                aria-label="Topology agent display limit"
                value={graphLimit}
                onChange={(e) => setGraphLimit(Number(e.target.value))}
                className="rounded border border-[#242a35] bg-[#0b0d10] px-1.5 py-0.5 font-mono text-[10px] text-[#e5e7eb]"
              >
                <option value={14}>14</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={0}>All</option>
              </select>
            </label>
          }
        >
          <div className="h-[380px] rounded border border-[#242a35] bg-[#0b0d10]">
            {agentsQ.isLoading ? (
              <div className="flex h-full items-center justify-center">
                <EmptyState message="Loading live agent topology..." />
              </div>
            ) : agentsQ.isError ? (
              <div className="flex h-full items-center justify-center">
                <EmptyState message="Failed to load agents from backend API." />
              </div>
            ) : agents.length === 0 ? (
              <div className="flex h-full items-center justify-center">
                <EmptyState message="No registered agents yet." />
              </div>
            ) : (
              <ReactFlow
                nodes={nodes}
                edges={edges}
                fitView
                proOptions={{ hideAttribution: true }}
              >
                <Background color="#1d222b" gap={20} />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}
          </div>
          {graphLimit > 0 && agents.length > graphLimit && (
            <p className="mt-2 text-[11px] text-[#6b7280]">
              Showing first {graphLimit} of {agents.length} registered agents in graph view.
            </p>
          )}
        </Panel>

        <Panel title="Recent Audit Activity">
          {!isAuthenticated ? (
            <EmptyState message="Connect your X-Owner-API-Key to inspect recent audit events." />
          ) : (auditQ.data ?? []).length === 0 ? (
            <EmptyState message="No audit events recorded yet." />
          ) : (
            <div className="max-h-[380px] divide-y divide-[#242a35] overflow-auto">
              {(auditQ.data ?? []).map((ev) => (
                <div key={ev.id} className="py-2 first:pt-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-[#60a5fa]">
                      {ev.event_type}
                    </span>
                    <span className="font-mono text-[10px] text-[#6b7280] tabular-nums">
                      {new Date(ev.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#9ca3af]">
                    {ev.reason || ev.actor_id}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
