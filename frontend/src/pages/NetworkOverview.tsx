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
import { Search } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../context/AuthContext";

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
    <div className="w-[228px] rounded-[4px] border border-[#D1D5DB] border-l-2 border-l-[#1D4ED8] bg-white px-3.5 py-3">
      <div className="text-[10px] font-medium uppercase tracking-wider text-[#1D4ED8]">
        Owner
      </div>
      <div className="mt-1 truncate font-mono text-[11.5px] font-medium text-[#0B1220]">
        {data.label}
      </div>
      <div className="mt-2 border-t border-[#F3F4F6] pt-1.5 text-[11px] text-[#6B7280] tabular-nums">
        {data.agentCount} linked {data.agentCount === 1 ? "agent" : "agents"}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-1.5 !w-1.5 !rounded-[1px] !border-white !bg-[#1D4ED8]"
      />
    </div>
  );
}

function AgentNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const accent = !data.isActive
    ? "border-l-[#B91C1C]"
    : data.isAvailable
      ? "border-l-[#047857]"
      : "border-l-[#B45309]";
  const statusText = !data.isActive
    ? "Deactivated"
    : data.isAvailable
      ? "Available"
      : "Unavailable";
  const statusColor = !data.isActive
    ? "text-[#B91C1C]"
    : data.isAvailable
      ? "text-[#047857]"
      : "text-[#B45309]";

  return (
    <div
      className={`w-[248px] rounded-[4px] border border-[#E5E7EB] border-l-2 bg-white px-3.5 py-2.5 transition hover:border-[#D1D5DB] ${accent} ${
        !data.isActive ? "opacity-70" : ""
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-1.5 !w-1.5 !rounded-[1px] !border-white !bg-[#9CA3AF]"
      />
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[12.5px] font-medium text-[#0B1220]">
          {data.name}
        </span>
        <span className={`shrink-0 text-[10px] font-medium ${statusColor}`}>
          {statusText}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
        <span className="truncate">{data.role}</span>
        <span className="shrink-0 font-mono text-[10px] text-[#9CA3AF]">
          {data.agentId.slice(0, 12)}
        </span>
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <div className="h-[3px] flex-1 bg-[#E5E7EB]">
          <div
            className="h-full bg-[#1D4ED8]"
            style={{ width: `${data.workloadPct}%` }}
          />
        </div>
        <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
          {data.workloadPct}%
        </span>
      </div>
    </div>
  );
}

const NODE_TYPES = {
  ownerNode: OwnerNode,
  agentNode: AgentNode,
};

function timelineDotColor(eventType: string): string {
  if (eventType.includes("attack") || eventType.includes("forged") || eventType.includes("rejected") || eventType.includes("failure") || eventType.includes("cancelled")) {
    return "bg-[#B91C1C]";
  }
  if (eventType.includes("verified") || eventType.includes("completed") || eventType.includes("recovered")) {
    return "bg-[#047857]";
  }
  if (eventType.includes("reassigned") || eventType.includes("timed_out")) {
    return "bg-[#B45309]";
  }
  return "bg-[#1D4ED8]";
}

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
    queryFn: () => api.listAuditEvents(apiKey, { limit: 18 }),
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
    let currentY = 24;

    for (const [ownerKey, group] of ownerGroups.entries()) {
      const rows = Math.ceil(group.length / 2);
      const groupHeight = Math.max(1, rows) * 108;
      const ownerNodeId = `owner-${ownerKey}`;

      nextNodes.push({
        id: ownerNodeId,
        type: "ownerNode",
        position: { x: 24, y: currentY + groupHeight / 2 - 42 },
        data: { label: ownerKey, agentCount: group.length },
      });

      group.forEach((agent, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        nextNodes.push({
          id: agent.id,
          type: "agentNode",
          position: { x: 320 + col * 288, y: currentY + row * 108 },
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
            stroke: !agent.is_active ? "#FCA5A5" : agent.is_available ? "#CBD5E1" : "#FCD34D",
            strokeWidth: 1.25,
          },
        });
      });

      currentY += groupHeight + 32;
    }

    return { nodes: nextNodes, edges: nextEdges, shownCount: shown.length };
  }, [filteredAgents, graphLimit]);

  const workflows = workflowsQ.data ?? [];
  const attacks = attacksQ.data ?? [];
  const passedAttacks = attacks.filter((a) => a.passed).length;

  const metric = (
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
      {/* Compact Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-[18px] font-semibold tracking-tight text-[#0B1220]">
          Network Overview
        </h1>
        <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
          {agentsQ.isLoading
            ? "loading registry"
            : agentsQ.isError
              ? "registry unavailable"
              : `${agents.length} registered / ${availableAgents.length} available`}
        </span>
      </div>

      {/* Unified Horizontal Metrics Strip */}
      <div className="grid grid-cols-2 divide-y divide-[#E5E7EB] border border-[#E5E7EB] bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#6B7280]">Active agents</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-[20px] font-medium tabular-nums ${
                agentsQ.isError ? "text-[#B91C1C]" : "text-[#0B1220]"
              }`}
            >
              {metric(agentsQ, activeAgents.length)}
            </span>
            {!agentsQ.isLoading && !agentsQ.isError && (
              <span className="text-[11px] text-[#6B7280]">
                {availableAgents.length} ready
              </span>
            )}
          </div>
        </div>

        <div className="border-l border-[#E5E7EB] px-5 py-3.5 lg:border-l-0">
          <div className="text-[11px] font-medium text-[#6B7280]">Workflows</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-[20px] font-medium tabular-nums ${
                workflowsQ.isError ? "text-[#B91C1C]" : "text-[#0B1220]"
              }`}
            >
              {metric(workflowsQ, workflows.length, true)}
            </span>
            {isAuthenticated && !workflowsQ.isLoading && !workflowsQ.isError && (
              <span className="text-[11px] text-[#6B7280]">
                {workflows.filter((w) => w.status === "completed").length} completed
              </span>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5">
          <div className="text-[11px] font-medium text-[#6B7280]">Attack checks</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-[20px] font-medium tabular-nums ${
                attacksQ.isError
                  ? "text-[#B91C1C]"
                  : isAuthenticated && attacks.length > 0 && passedAttacks === attacks.length
                    ? "text-[#047857]"
                    : "text-[#0B1220]"
              }`}
            >
              {metric(attacksQ, `${passedAttacks}/${attacks.length}`, true)}
            </span>
            {!isAuthenticated && (
              <span className="text-[11px] text-[#9CA3AF]">auth required</span>
            )}
          </div>
        </div>

        <div className="border-l border-[#E5E7EB] px-5 py-3.5 lg:border-l-0">
          <div className="text-[11px] font-medium text-[#6B7280]">Audit events</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`font-mono text-[20px] font-medium tabular-nums ${
                auditQ.isError ? "text-[#B91C1C]" : "text-[#0B1220]"
              }`}
            >
              {metric(auditQ, auditQ.data?.length ?? 0, true)}
            </span>
            {isAuthenticated && !auditQ.isLoading && !auditQ.isError && (
              <span className="text-[11px] text-[#6B7280]">recent</span>
            )}
          </div>
        </div>
      </div>

      {/* Dominant Workspace: Topology + Compact Event Timeline */}
      <div className="grid gap-4 xl:grid-cols-12">
        <section className="flex flex-col border border-[#E5E7EB] bg-white xl:col-span-8 2xl:col-span-9">
          {/* Flat Graph Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-2.5">
            <div className="flex items-center gap-4">
              <h2 className="text-[12.5px] font-semibold text-[#0B1220]">
                Topology
              </h2>
              <div className="hidden items-center gap-3 text-[11px] text-[#6B7280] sm:flex">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 bg-[#1D4ED8]" /> Owner
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 bg-[#047857]" /> Available
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 bg-[#B45309]" /> Unavailable
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 bg-[#B91C1C]" /> Deactivated
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#9CA3AF]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter..."
                  className="w-32 rounded-[4px] border border-[#D1D5DB] bg-white py-1 pl-6 pr-2 text-[11.5px] text-[#0B1220] outline-none focus:border-[#1D4ED8] sm:w-40"
                />
              </div>
              <select
                aria-label="Filter agents by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11.5px] text-[#374151] outline-none focus:border-[#1D4ED8]"
              >
                <option value="all">All</option>
                <option value="active">Active</option>
                <option value="available">Available</option>
                <option value="unavailable">Unavailable</option>
                <option value="deactivated">Deactivated</option>
              </select>
              <select
                aria-label="Topology agent display limit"
                value={graphLimit}
                onChange={(e) => setGraphLimit(Number(e.target.value))}
                className="rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 font-mono text-[11px] text-[#374151] outline-none focus:border-[#1D4ED8]"
              >
                <option value={10}>10</option>
                <option value={14}>14</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={0}>All</option>
              </select>
            </div>
          </div>

          {/* Spacious Interactive Canvas */}
          <div className="h-[540px] w-full bg-[#F8F9FB]">
            {agentsQ.isLoading ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[#6B7280]">
                Loading topology...
              </div>
            ) : agentsQ.isError ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[#B91C1C]">
                Failed to load agents from backend API.
              </div>
            ) : filteredAgents.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[#6B7280]">
                No agents match the current filter.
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
                <Background color="#D1D5DB" bgColor="#F8F9FB" gap={24} size={1} />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[#E5E7EB] px-4 py-2 font-mono text-[10.5px] text-[#6B7280] tabular-nums">
            <span>
              showing {shownCount} / {filteredAgents.length} matching ({agents.length} total)
            </span>
            <span>scroll to zoom · drag to pan</span>
          </div>
        </section>

        {/* Compact Event Timeline */}
        <section className="flex flex-col border border-[#E5E7EB] bg-white xl:col-span-4 2xl:col-span-3">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-4 py-2.5">
            <h2 className="text-[12.5px] font-semibold text-[#0B1220]">
              Event Timeline
            </h2>
            {isAuthenticated && !auditQ.isLoading && !auditQ.isError && (
              <span className="font-mono text-[10.5px] text-[#6B7280] tabular-nums">
                {auditQ.data?.length ?? 0}
              </span>
            )}
          </div>

          <div className="max-h-[572px] flex-1 overflow-auto px-4 py-3">
            {!isAuthenticated ? (
              <div className="py-12 text-center text-[12px] text-[#6B7280]">
                Connect an owner key to view audit events.
              </div>
            ) : auditQ.isLoading ? (
              <div className="py-12 text-center text-[12px] text-[#6B7280]">
                Loading events...
              </div>
            ) : auditQ.isError ? (
              <div className="py-12 text-center text-[12px] text-[#B91C1C]">
                Failed to load audit events.
              </div>
            ) : (auditQ.data ?? []).length === 0 ? (
              <div className="py-12 text-center text-[12px] text-[#6B7280]">
                No audit events recorded.
              </div>
            ) : (
              <ol className="relative space-y-4 border-l border-[#E5E7EB] pl-4">
                {(auditQ.data ?? []).map((ev) => (
                  <li key={ev.id} className="relative">
                    <span
                      className={`absolute -left-[21px] top-1.5 h-2 w-2 rounded-[1px] ring-4 ring-white ${timelineDotColor(ev.event_type)}`}
                    />
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-[10.5px] font-medium text-[#0B1220]">
                        {ev.event_type}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[#9CA3AF] tabular-nums">
                        {new Date(ev.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-[#4B5563]">
                      {ev.reason || "Event recorded"}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-[#9CA3AF]">
                      {ev.actor_id}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
