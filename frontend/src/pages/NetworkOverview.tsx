import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Activity,
  Bot,
  Building2,
  GitBranch,
  Search,
  ShieldAlert,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { EmptyState, MetricTile, Panel, StatusBadge } from "../components/ui";

type StatusFilter = "all" | "active" | "available" | "unavailable" | "deactivated";

type OwnerNodeData = { label: string; agentCount: number };
type AgentNodeData = {
  name: string;
  role: string;
  agentId: string;
  isActive: boolean;
  isAvailable: boolean;
  workloadPct: number;
};

function OwnerNode({ data }: NodeProps<Node<OwnerNodeData>>) {
  return (
    <div className="w-[215px] rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 shadow-sm">
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white">
          <Building2 className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#2563EB]">
            Owner
          </div>
          <div className="truncate font-mono text-[11.5px] font-semibold text-[#0F172A]">
            {data.label}
          </div>
        </div>
      </div>
      <div className="mt-2 border-t border-[#DBEAFE] pt-1.5 font-mono text-[10px] text-[#475569]">
        {data.agentCount} agent{data.agentCount === 1 ? "" : "s"} shown
      </div>
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !bg-[#2563EB] !border-white" />
    </div>
  );
}

function AgentNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const dotColor = !data.isActive
    ? "bg-[#DC2626]"
    : data.isAvailable
      ? "bg-[#059669]"
      : "bg-[#D97706]";
  const statusLabel = !data.isActive
    ? "Deactivated"
    : data.isAvailable
      ? "Available"
      : "Unavailable";
  const borderClass = !data.isActive
    ? "border-[#FECACA]"
    : data.isAvailable
      ? "border-[#E2E8F0] hover:border-[#2563EB]/60"
      : "border-[#FDE68A]";

  return (
    <div
      className={`w-[240px] rounded-xl border bg-white px-3.5 py-2.5 shadow-sm transition ${borderClass} ${
        !data.isActive ? "opacity-75" : ""
      }`}
    >
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !bg-[#94A3B8] !border-white" />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-[var(--font-heading)] text-[12.5px] font-semibold text-[#0F172A]">
            {data.name}
          </div>
          <div className="truncate text-[10.5px] text-[#64748B]">
            {data.role} · <span className="font-mono">{data.agentId.slice(0, 12)}</span>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[9.5px] font-medium text-[#475569]">
          <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
          {statusLabel}
        </span>
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#E2E8F0]">
          <div
            className="h-full rounded-full bg-[#2563EB]"
            style={{ width: `${data.workloadPct}%` }}
          />
        </div>
        <span className="font-mono text-[10px] font-medium text-[#475569] tabular-nums">
          {data.workloadPct}% load
        </span>
      </div>
    </div>
  );
}

const NODE_TYPES = {
  ownerNode: OwnerNode,
  agentNode: AgentNode,
};

export function NetworkOverview() {
  const { apiKey, isAuthenticated, clearApiKey } = useAuth();
  const [graphLimit, setGraphLimit] = useState<number>(14);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState<string>("");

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
    queryFn: () => api.listAuditEvents(apiKey, { limit: 15 }),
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

  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (statusFilter === "active" && !a.is_active) return false;
      if (statusFilter === "available" && (!a.is_active || !a.is_available)) return false;
      if (statusFilter === "unavailable" && (!a.is_active || a.is_available)) return false;
      if (statusFilter === "deactivated" && a.is_active) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        (a.owner_id ?? a.owner).toLowerCase().includes(q)
      );
    });
  }, [agents, statusFilter, search]);

  const { nodes, edges, shownCount } = useMemo(() => {
    const shown = graphLimit === 0 ? filteredAgents : filteredAgents.slice(0, graphLimit);
    const ownerGroups = new Map<string, typeof shown>();
    for (const ag of shown) {
      const key = ag.owner_id ?? ag.owner;
      const list = ownerGroups.get(key) ?? [];
      list.push(ag);
      ownerGroups.set(key, list);
    }

    const nextNodes: Node[] = [];
    const nextEdges: Edge[] = [];
    let currentY = 20;

    for (const [ownerKey, group] of ownerGroups.entries()) {
      const rows = Math.ceil(group.length / 2);
      const groupHeight = Math.max(1, rows) * 96;
      const ownerNodeId = `owner-${ownerKey}`;

      nextNodes.push({
        id: ownerNodeId,
        type: "ownerNode",
        position: { x: 24, y: currentY + groupHeight / 2 - 44 },
        data: { label: ownerKey, agentCount: group.length },
      });

      group.forEach((agent, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        nextNodes.push({
          id: agent.id,
          type: "agentNode",
          position: { x: 310 + col * 276, y: currentY + row * 96 },
          data: {
            name: agent.name,
            role: agent.role,
            agentId: agent.id,
            isActive: agent.is_active,
            isAvailable: agent.is_available,
            workloadPct: Math.round(agent.current_workload * 100),
          },
        });
        nextEdges.push({
          id: `e-${ownerKey}-${agent.id}`,
          source: ownerNodeId,
          target: agent.id,
          type: "smoothstep",
          style: {
            stroke: !agent.is_active ? "#FECACA" : agent.is_available ? "#93C5FD" : "#FCD34D",
            strokeWidth: 1.5,
          },
        });
      });

      currentY += groupHeight + 28;
    }

    return { nodes: nextNodes, edges: nextEdges, shownCount: shown.length };
  }, [filteredAgents, graphLimit]);

  const workflows = workflowsQ.data ?? [];
  const attacks = attacksQ.data ?? [];
  const passedAttacks = attacks.filter((a) => a.passed).length;

  const metricValue = (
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
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-[#0F172A]">
            Network Overview
          </h1>
          <p className="mt-1 text-[13px] text-[#64748B]">
            Real-time ownership topology, active agent capacity, workflow health, and recent audit activity.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge tone={agentsQ.isError ? "crit" : agents.length > 0 ? "ok" : "neutral"}>
            {agentsQ.isLoading
              ? "loading registry..."
              : agentsQ.isError
                ? "registry error"
                : `${agents.length} registered`}
          </StatusBadge>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Active Agents"
          value={metricValue(agentsQ, activeAgents.length)}
          tone={agentsQ.isError ? "error" : "default"}
          icon={<Bot className="h-4 w-4" />}
          sub={
            agentsQ.isLoading
              ? "Fetching registry..."
              : agentsQ.isError
                ? "Unable to reach registry API"
                : `${availableAgents.length} available for STAM`
          }
        />
        <MetricTile
          label="Workflows (Owner)"
          value={metricValue(workflowsQ, workflows.length, true)}
          tone={workflowsQ.isError ? "error" : "default"}
          icon={<GitBranch className="h-4 w-4" />}
          sub={
            !isAuthenticated
              ? "Connect owner key to view"
              : workflowsQ.isLoading
                ? "Loading workflows..."
                : workflowsQ.isError
                  ? "Failed to load workflows"
                  : `${workflows.filter((w) => w.status === "completed").length} completed`
          }
        />
        <MetricTile
          label="Attack Defenses"
          value={metricValue(attacksQ, `${passedAttacks}/${attacks.length}`, true)}
          tone={attacksQ.isError ? "error" : passedAttacks > 0 && passedAttacks === attacks.length ? "ok" : "default"}
          icon={<ShieldAlert className="h-4 w-4" />}
          sub={
            !isAuthenticated
              ? "Connect owner key to view"
              : attacksQ.isLoading
                ? "Loading attack history..."
                : attacksQ.isError
                  ? "Failed to load attack runs"
                  : "passed attack simulations"
          }
        />
        <MetricTile
          label="Recent Audit Events"
          value={metricValue(auditQ, auditQ.data?.length ?? 0, true)}
          tone={auditQ.isError ? "error" : "default"}
          icon={<Activity className="h-4 w-4" />}
          sub={
            !isAuthenticated
              ? "Connect owner key to view"
              : auditQ.isLoading
                ? "Loading audit stream..."
                : auditQ.isError
                  ? "Failed to load audit log"
                  : "append-only event log"
          }
        />
      </div>

      {/* Main Grid: Topology + Recent Activity */}
      <div className="grid gap-5 xl:grid-cols-3">
        <Panel
          title="Agent Topology"
          subtitle="Owner accounts linked to registered agents and current workload"
          className="xl:col-span-2"
          actions={
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter nodes..."
                  className="w-36 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pl-8 pr-2.5 text-[11.5px] text-[#0F172A] outline-none transition focus:border-[#2563EB] focus:bg-white sm:w-44"
                />
              </div>
              <select
                aria-label="Filter agents by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-[11.5px] font-medium text-[#334155] outline-none focus:border-[#2563EB]"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="available">Available</option>
                <option value="unavailable">Unavailable</option>
                <option value="deactivated">Deactivated</option>
              </select>
              <select
                aria-label="Topology agent display limit"
                value={graphLimit}
                onChange={(e) => setGraphLimit(Number(e.target.value))}
                className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[11.5px] text-[#334155] outline-none focus:border-[#2563EB]"
              >
                <option value={10}>Limit: 10</option>
                <option value={14}>Limit: 14</option>
                <option value={25}>Limit: 25</option>
                <option value={50}>Limit: 50</option>
                <option value={0}>Show All</option>
              </select>
            </>
          }
        >
          <div className="h-[440px] overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]">
            {agentsQ.isLoading ? (
              <div className="flex h-full items-center justify-center p-6">
                <EmptyState message="Loading live agent topology..." />
              </div>
            ) : agentsQ.isError ? (
              <div className="flex h-full items-center justify-center p-6">
                <EmptyState message="Failed to load agents from backend API." />
              </div>
            ) : filteredAgents.length === 0 ? (
              <div className="flex h-full items-center justify-center p-6">
                <EmptyState message="No agents match the selected filters." />
              </div>
            ) : (
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                fitView
                minZoom={0.25}
                maxZoom={1.5}
                proOptions={{ hideAttribution: true }}
              >
                <Background color="#CBD5E1" bgColor="#F8FAFC" gap={22} size={1} />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#64748B]">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#2563EB]" /> Owner
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#059669]" /> Available
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#D97706]" /> Unavailable
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#DC2626]" /> Deactivated
              </span>
            </div>
            <span className="font-mono text-[11px] tabular-nums">
              Showing {shownCount} of {filteredAgents.length} matching ({agents.length} total)
            </span>
          </div>
        </Panel>

        <Panel
          title="Recent Audit Activity"
          subtitle="Latest owner, identity, STAM, and security events"
        >
          {!isAuthenticated ? (
            <EmptyState message="Connect your X-Owner-API-Key to inspect recent audit events." />
          ) : auditQ.isLoading ? (
            <EmptyState message="Loading audit stream..." />
          ) : auditQ.isError ? (
            <EmptyState message="Failed to load audit events from backend API." />
          ) : (auditQ.data ?? []).length === 0 ? (
            <EmptyState message="No audit events recorded yet." />
          ) : (
            <div className="max-h-[440px] divide-y divide-[#E2E8F0] overflow-auto pr-1">
              {(auditQ.data ?? []).map((ev) => (
                <div key={ev.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#2563EB]">
                      {ev.event_type}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-[#64748B] tabular-nums">
                      {new Date(ev.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[12px] leading-snug text-[#334155]">
                    {ev.reason || "Event recorded"}
                  </p>
                  <p className="mt-1 font-mono text-[10.5px] text-[#64748B]">
                    actor: {ev.actor_id}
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
