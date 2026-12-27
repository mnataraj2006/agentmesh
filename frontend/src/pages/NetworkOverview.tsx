import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Background,
  Controls,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { EmptyState, MetricTile, Panel, StatusBadge } from "../components/ui";

export function NetworkOverview() {
  const { apiKey, isAuthenticated } = useAuth();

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

  const agents = agentsQ.data ?? [];
  const activeAgents = agents.filter((a) => a.is_active);
  const availableAgents = activeAgents.filter((a) => a.is_available);

  const { nodes, edges } = useMemo(() => {
    const shown = agents.slice(0, 14);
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
  }, [agents]);

  const workflows = workflowsQ.data ?? [];
  const attacks = attacksQ.data ?? [];
  const passedAttacks = attacks.filter((a) => a.passed).length;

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
        <StatusBadge tone={agents.length > 0 ? "ok" : "neutral"}>
          {agents.length} registered
        </StatusBadge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          label="Active Agents"
          value={activeAgents.length}
          sub={`${availableAgents.length} available for STAM`}
        />
        <MetricTile
          label="Workflows (Owner)"
          value={isAuthenticated ? workflows.length : "—"}
          sub={
            isAuthenticated
              ? `${workflows.filter((w) => w.status === "completed").length} completed`
              : "Connect owner key"
          }
        />
        <MetricTile
          label="Attack Runs"
          value={isAuthenticated ? `${passedAttacks}/${attacks.length}` : "—"}
          sub={isAuthenticated ? "passed defenses" : "Connect owner key"}
        />
        <MetricTile
          label="Recent Audit Events"
          value={isAuthenticated ? (auditQ.data?.length ?? 0) : "—"}
          sub="append-only log"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Agent Topology (Live Registry)" className="lg:col-span-2">
          <div className="h-[380px] rounded border border-[#242a35] bg-[#0b0d10]">
            {agents.length === 0 ? (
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
          {agents.length > 14 && (
            <p className="mt-2 text-[11px] text-[#6b7280]">
              Showing first 14 of {agents.length} registered agents in graph view.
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
