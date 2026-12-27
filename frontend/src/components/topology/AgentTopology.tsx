import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  LayoutGrid,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Search,
  X,
} from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import { api, type AgentProfile, type WorkflowDetail } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { applyElkLayout } from "./layout";
import {
  TOPOLOGY_EDGE_TYPES,
  TOPOLOGY_NODE_TYPES,
  type AgentNodeData,
  type OwnerClusterData,
  type TaskFlowEdgeData,
  type TaskFlowNodeData,
} from "./nodes";

type ViewMode = "registry" | "collaboration";
type StatusFilter = "all" | "active" | "available" | "unavailable" | "deactivated";

interface AgentTopologyProps {
  agents: AgentProfile[];
  workflows: WorkflowDetail[];
  isLoading: boolean;
  isError: boolean;
}

export function AgentTopology({
  agents,
  workflows,
  isLoading,
  isError,
}: AgentTopologyProps) {
  const { apiKey, isAuthenticated } = useAuth();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>("registry");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [graphLimit, setGraphLimit] = useState<number>(14);
  const [collapsedOwners, setCollapsedOwners] = useState<Set<string>>(new Set());
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);

  // Respect OS prefers-reduced-motion automatically, with explicit toggle.
  const [motionEnabled, setMotionEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  const [laidOutEdges, setLaidOutEdges] = useState<Edge[]>([]);

  // Select latest workflow automatically in Collaboration view.
  useEffect(() => {
    if (!selectedWorkflowId && workflows.length > 0) {
      setSelectedWorkflowId(workflows[0].id);
    }
  }, [workflows, selectedWorkflowId]);

  const activeWorkflow = useMemo(
    () => workflows.find((w) => w.id === selectedWorkflowId) ?? workflows[0] ?? null,
    [workflows, selectedWorkflowId]
  );

  // Track fullscreen exit via Esc.
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  };

  const toggleOwnerCollapse = useCallback((ownerKey: string) => {
    setCollapsedOwners((prev) => {
      const next = new Set(prev);
      if (next.has(ownerKey)) next.delete(ownerKey);
      else next.add(ownerKey);
      return next;
    });
  }, []);

  // Filter agents by name, role, owner, OR capability.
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
        (a.owner_id ?? a.owner).toLowerCase().includes(q) ||
        a.capabilities.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [agents, search, statusFilter]);

  const visibleAgents = useMemo(
    () => (graphLimit === 0 ? filteredAgents : filteredAgents.slice(0, graphLimit)),
    [filteredAgents, graphLimit]
  );

  // Fetch REAL persisted trust scores for visible agents when authenticated (never invent trust!).
  const trustQueries = useQueries({
    queries: isAuthenticated && viewMode === "registry"
      ? visibleAgents.slice(0, 25).map((a) => ({
          queryKey: ["trust", a.id, apiKey],
          queryFn: () => api.getTrust(a.id, apiKey),
          staleTime: 15000,
        }))
      : [],
  });

  // Stable string signature so useQueries' fresh array reference never triggers ELK loops.
  const trustSignature = trustQueries
    .map((q) => (q.data ? `${q.data.agent_id}:${q.data.posterior_mean}:${q.data.is_cold_start}` : ""))
    .filter(Boolean)
    .join("|");

  const trustByAgentId = useMemo(() => {
    const map = new Map<string, { mean: number; coldStart: boolean }>();
    if (!trustSignature) return map;
    for (const part of trustSignature.split("|")) {
      const [id, meanStr, coldStr] = part.split(":");
      map.set(id, { mean: Number(meanStr), coldStart: coldStr === "true" });
    }
    return map;
  }, [trustSignature]);

  // Compute raw graph nodes + edges before ELK layout.
  const { rawNodes, rawEdges } = useMemo(() => {
    if (viewMode === "collaboration" && activeWorkflow) {
      const agentById = new Map(agents.map((a) => [a.id, a]));
      const nodes: Node[] = [];
      const edges: Edge[] = [];

      // Optional coordinator root node when assigned
      const coordId = activeWorkflow.coordinator_agent_id;
      const coordNodeId = coordId ? `coord-${coordId}` : null;
      if (coordId && coordNodeId) {
        const coord = agentById.get(coordId);
        nodes.push({
          id: coordNodeId,
          type: "agentNode",
          position: { x: 0, y: 0 },
          data: {
            agentId: coordId,
            name: coord?.name ?? coordId.slice(0, 14),
            role: "Coordinator",
            isActive: coord?.is_active ?? true,
            isAvailable: coord?.is_available ?? true,
            workloadPct: Math.round((coord?.current_workload ?? 0) * 100),
            trustMean: null,
            trustColdStart: true,
            hasPublicKey: Boolean(coord?.key_fingerprint),
            eventPulse:
              activeWorkflow.status === "scheduled" || activeWorkflow.status === "running"
                ? "executing"
                : null,
            width: 244,
            height: 88,
          } satisfies AgentNodeData,
        });
      }

      for (const task of activeWorkflow.tasks) {
        const ag = task.assigned_agent_id ? agentById.get(task.assigned_agent_id) : undefined;
        nodes.push({
          id: `task-${task.task_key}`,
          type: "taskFlow",
          position: { x: 0, y: 0 },
          data: {
            taskKey: task.task_key,
            roleName: task.role_name,
            agentId: task.assigned_agent_id,
            agentName: ag?.name ?? task.assigned_agent_id ?? "Unassigned",
            status: task.status,
            attempt: task.attempt,
            maxAttempts: task.max_attempts,
            recoveryStatus: task.recovery_status,
            assignmentScore: task.assignment_score,
            width: 244,
            height: 92,
          } satisfies TaskFlowNodeData,
        });

        const edgeState: TaskFlowEdgeData["state"] =
          task.status === "completed"
            ? "verified"
            : task.status === "failed" || task.status === "timed_out" || task.status === "cancelled"
              ? "failed"
              : task.recovery_status === "reassigned" || task.recovery_status === "recovered"
                ? "reassigned"
                : task.status === "assigned" || task.status === "accepted" || task.status === "running"
                  ? "active"
                  : "pending";

        if (task.depends_on.length === 0 && coordNodeId) {
          edges.push({
            id: `e-coord-${task.task_key}`,
            source: coordNodeId,
            target: `task-${task.task_key}`,
            type: "taskFlow",
            data: { state: edgeState, motionEnabled } satisfies TaskFlowEdgeData,
          });
        } else {
          for (const dep of task.depends_on) {
            edges.push({
              id: `e-${dep}-${task.task_key}`,
              source: `task-${dep}`,
              target: `task-${task.task_key}`,
              type: "taskFlow",
              data: { state: edgeState, motionEnabled } satisfies TaskFlowEdgeData,
            });
          }
        }
      }
      return { rawNodes: nodes, rawEdges: edges };
    }

    // Registry View: Owner cluster -> Agent ownership edges (NEVER animated as communication!)
    const ownerGroups = new Map<string, AgentProfile[]>();
    for (const ag of visibleAgents) {
      const key = ag.owner || ag.owner_id || "unknown";
      const list = ownerGroups.get(key) ?? [];
      list.push(ag);
      ownerGroups.set(key, list);
    }

    const nodes: Node[] = [];
    const edges: Edge[] = [];
    for (const [ownerKey, group] of ownerGroups.entries()) {
      const collapsed = collapsedOwners.has(ownerKey);
      const ownerNodeId = `owner-${ownerKey}`;
      nodes.push({
        id: ownerNodeId,
        type: "ownerCluster",
        position: { x: 0, y: 0 },
        data: {
          ownerKey,
          agentCount: group.length,
          activeCount: group.filter((a) => a.is_active).length,
          collapsed,
          onToggle: toggleOwnerCollapse,
          width: 228,
          height: 88,
        } satisfies OwnerClusterData,
      });

      if (!collapsed) {
        for (const ag of group) {
          const trust = trustByAgentId.get(ag.id);
          nodes.push({
            id: ag.id,
            type: "agentNode",
            position: { x: 0, y: 0 },
            data: {
              agentId: ag.id,
              name: ag.name,
              role: ag.role,
              isActive: ag.is_active,
              isAvailable: ag.is_available,
              workloadPct: Math.round(ag.current_workload * 100),
              trustMean: trust?.mean ?? null,
              trustColdStart: trust?.coldStart ?? true,
              hasPublicKey: Boolean(ag.key_fingerprint),
              eventPulse: !ag.is_active ? null : ag.current_workload > 0 ? "executing" : null,
              width: 244,
              height: 88,
            } satisfies AgentNodeData,
          });
          edges.push({
            id: `own-${ownerKey}-${ag.id}`,
            source: ownerNodeId,
            target: ag.id,
            type: "ownership",
          });
        }
      }
    }
    return { rawNodes: nodes, rawEdges: edges };
  }, [
    viewMode,
    activeWorkflow,
    agents,
    visibleAgents,
    collapsedOwners,
    toggleOwnerCollapse,
    trustByAgentId,
    motionEnabled,
  ]);

  // Compute stable layout key so ELK only runs when topology structure actually changes.
  const topologyKey = useMemo(
    () =>
      [
        viewMode,
        layoutTick,
        rawNodes.map((n) => n.id).join(","),
        rawEdges.map((e) => e.id).join(","),
      ].join("::"),
    [viewMode, layoutTick, rawNodes, rawEdges]
  );

  // Keep latest node data synced cleanly without re-running ELK layout.
  const [positionsById, setPositionsById] = useState<Map<string, { x: number; y: number }>>(new Map());

  useEffect(() => {
    let cancelled = false;
    void applyElkLayout(rawNodes, rawEdges, {
      direction: "RIGHT",
      layerSpacing: viewMode === "collaboration" ? 104 : 96,
      nodeSpacing: 26,
    })
      .then((positioned) => {
        if (cancelled) return;
        const nextPos = new Map<string, { x: number; y: number }>();
        for (const n of positioned) {
          nextPos.set(n.id, n.position);
        }
        setPositionsById(nextPos);
        setLaidOutEdges(rawEdges);
      })
      .catch(() => {
        if (!cancelled) {
          setLaidOutEdges(rawEdges);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topologyKey]);

  // Apply positions, hover-connected highlighting & selected state synchronously.
  const connectedIds = useMemo(() => {
    if (!hoveredNodeId) return null;
    const set = new Set<string>([hoveredNodeId]);
    for (const e of rawEdges) {
      if (e.source === hoveredNodeId) set.add(e.target);
      if (e.target === hoveredNodeId) set.add(e.source);
    }
    return set;
  }, [hoveredNodeId, rawEdges]);

  const renderedNodes = useMemo(
    () =>
      rawNodes.map((n, idx) => ({
        ...n,
        position: positionsById.get(n.id) ?? { x: (idx % 3) * 280, y: Math.floor(idx / 3) * 110 },
        data: {
          ...n.data,
          isSelected: n.id === selectedNodeId,
          isDimmed: connectedIds ? !connectedIds.has(n.id) : false,
        },
      })),
    [rawNodes, positionsById, selectedNodeId, connectedIds]
  );

  const renderedEdges = useMemo(
    () =>
      (laidOutEdges.length === rawEdges.length ? laidOutEdges : rawEdges).map((e) => {
        const isConnected =
          !connectedIds || (connectedIds.has(e.source) && connectedIds.has(e.target));
        return {
          ...e,
          style: { ...e.style, opacity: isConnected ? 1 : 0.18 },
          data:
            e.type === "taskFlow"
              ? { ...e.data, motionEnabled, highlighted: Boolean(hoveredNodeId && isConnected) }
              : e.data,
        };
      }),
    [laidOutEdges, rawEdges, connectedIds, motionEnabled, hoveredNodeId]
  );

  // Detail inspector lookup for selected node.
  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedNodeId) ?? null,
    [agents, selectedNodeId]
  );
  const selectedTask = useMemo(() => {
    if (!selectedNodeId?.startsWith("task-") || !activeWorkflow) return null;
    const key = selectedNodeId.slice(5);
    return activeWorkflow.tasks.find((t) => t.task_key === key) ?? null;
  }, [selectedNodeId, activeWorkflow]);

  return (
    <section
      ref={containerRef}
      className={`flex h-full min-h-0 min-w-0 flex-col border border-[#E5E7EB] bg-white ${
        motionEnabled ? "am-motion-enabled" : ""
      } ${isFullscreen ? "h-[100dvh] w-screen" : ""}`}
    >
      {/* Clean Enterprise Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[12.5px] font-semibold text-[#0B1220]">
            Agent Topology
          </h2>
          {/* View Mode Switcher */}
          <div className="inline-flex rounded-[4px] border border-[#D1D5DB] bg-[#F8F9FB] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setViewMode("registry");
                setSelectedNodeId(null);
              }}
              className={`rounded-[3px] px-2.5 py-0.5 font-medium transition cursor-pointer ${
                viewMode === "registry"
                  ? "bg-white text-[#0B1220] shadow-xs"
                  : "text-[#6B7280] hover:text-[#0B1220]"
              }`}
            >
              Registry
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("collaboration");
                setSelectedNodeId(null);
              }}
              className={`rounded-[3px] px-2.5 py-0.5 font-medium transition cursor-pointer ${
                viewMode === "collaboration"
                  ? "bg-white text-[#0B1220] shadow-xs"
                  : "text-[#6B7280] hover:text-[#0B1220]"
              }`}
            >
              Live Collaboration
            </button>
          </div>

          <span className="hidden text-[10.5px] text-[#6B7280] md:inline">
            {viewMode === "registry"
              ? "Dashed edges denote ownership (not communication)"
              : "Animated edges show active workflow DAG flow"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === "registry" ? (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#9CA3AF]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name or capability..."
                  className="w-36 rounded-[4px] border border-[#D1D5DB] bg-white py-1 pl-6 pr-2 text-[11px] text-[#0B1220] outline-none focus:border-[#1D4ED8] sm:w-44"
                />
              </div>
              <select
                aria-label="Filter agents by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] outline-none focus:border-[#1D4ED8]"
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
            </>
          ) : (
            <select
              aria-label="Select workflow"
              value={activeWorkflow?.id ?? ""}
              onChange={(e) => setSelectedWorkflowId(e.target.value)}
              disabled={workflows.length === 0}
              className="max-w-[220px] rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 font-mono text-[11px] text-[#374151] outline-none focus:border-[#1D4ED8]"
            >
              {workflows.length === 0 ? (
                <option value="">No workflows</option>
              ) : (
                workflows.map((wf) => (
                  <option key={wf.id} value={wf.id}>
                    {wf.title} ({wf.status})
                  </option>
                ))
              )}
            </select>
          )}

          <button
            type="button"
            onClick={() => setMotionEnabled((m) => !m)}
            title={motionEnabled ? "Pause motion animations" : "Enable motion animations"}
            aria-label={motionEnabled ? "Pause animations" : "Enable animations"}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
          >
            {motionEnabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={() => setLayoutTick((t) => t + 1)}
            title="Re-run ELK automatic layout"
            aria-label="Re-layout graph"
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
          >
            <LayoutGrid className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] hover:bg-[#F3F4F6] cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Main Canvas + Optional Node Detail Side Panel */}
      <div className="relative flex min-h-0 min-w-0 flex-1 bg-[#FFFFFF]">
        <div className="h-full min-h-0 w-full min-w-0">
          {viewMode === "collaboration" && !isAuthenticated ? (
            <div className="flex h-full items-center justify-center text-[12px] text-[#6B7280]">
              Connect an owner key to inspect live workflow collaboration DAGs.
            </div>
          ) : viewMode === "collaboration" && !activeWorkflow ? (
            <div className="flex h-full items-center justify-center text-[12px] text-[#6B7280]">
              No workflows found for this owner. Launch one in Task Console.
            </div>
          ) : isLoading ? (
            <div className="flex h-full items-center justify-center text-[12px] text-[#6B7280]">
              Loading topology...
            </div>
          ) : isError ? (
            <div className="flex h-full items-center justify-center text-[12px] text-[#B91C1C]">
              Failed to load topology data from backend API.
            </div>
          ) : renderedNodes.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[12px] text-[#6B7280]">
              No agents match the current filter.
            </div>
          ) : (
            <ReactFlow
              nodes={renderedNodes}
              edges={renderedEdges}
              nodeTypes={TOPOLOGY_NODE_TYPES}
              edgeTypes={TOPOLOGY_EDGE_TYPES}
              fitView
              fitViewOptions={{ padding: 0.18 }}
              minZoom={0.2}
              maxZoom={1.6}
              onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
              onNodeMouseLeave={() => setHoveredNodeId(null)}
              onNodeClick={(_, node) => setSelectedNodeId(node.id)}
              onPaneClick={() => setSelectedNodeId(null)}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="#E5E7EB" bgColor="#FFFFFF" gap={24} size={1} />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                style={{ width: 148, height: 96 }}
                nodeColor={(n) =>
                  n.type === "ownerCluster" ? "#1D4ED8" : n.type === "taskFlow" ? "#047857" : "#94A3B8"
                }
                maskColor="rgba(248, 249, 251, 0.72)"
              />
            </ReactFlow>
          )}
        </div>

        {/* Node Detail Side Panel */}
        {(selectedAgent || selectedTask) && (
          <aside className="absolute right-0 top-0 z-10 h-full w-72 border-l border-[#E5E7EB] bg-white p-4 overflow-auto">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                {selectedAgent ? "Agent Details" : "Task Details"}
              </span>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="text-[#6B7280] hover:text-[#0B1220] cursor-pointer"
                aria-label="Close detail panel"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {selectedAgent && (
              <div className="mt-3 space-y-3 text-[12px]">
                <div>
                  <div className="font-semibold text-[#0B1220]">{selectedAgent.name}</div>
                  <div className="font-mono text-[10.5px] text-[#6B7280]">{selectedAgent.id}</div>
                </div>
                <dl className="grid grid-cols-2 gap-y-2 border-t border-[#F3F4F6] pt-2.5 text-[11px]">
                  <dt className="text-[#6B7280]">Role</dt>
                  <dd className="text-right text-[#0B1220]">{selectedAgent.role}</dd>
                  <dt className="text-[#6B7280]">Status</dt>
                  <dd className="text-right text-[#0B1220]">
                    {!selectedAgent.is_active
                      ? "Deactivated"
                      : selectedAgent.is_available
                        ? "Available"
                        : "Unavailable"}
                  </dd>
                  <dt className="text-[#6B7280]">Workload</dt>
                  <dd className="text-right font-mono text-[#0B1220]">
                    {Math.round(selectedAgent.current_workload * 100)}%
                  </dd>
                  <dt className="text-[#6B7280]">Trust mean</dt>
                  <dd className="text-right font-mono text-[#0B1220]">
                    {trustByAgentId.has(selectedAgent.id)
                      ? trustByAgentId.get(selectedAgent.id)!.mean.toFixed(3)
                      : "auth req"}
                  </dd>
                </dl>
                <div className="border-t border-[#F3F4F6] pt-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#6B7280]">
                    Key Fingerprint
                  </div>
                  <div className="mt-1 break-all font-mono text-[10px] text-[#374151]">
                    {selectedAgent.key_fingerprint ?? "none"}
                  </div>
                </div>
                <div className="border-t border-[#F3F4F6] pt-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#6B7280]">
                    Capabilities
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {selectedAgent.capabilities.map((cap) => (
                      <span
                        key={cap}
                        className="rounded-[3px] border border-[#E5E7EB] bg-[#F8F9FB] px-1.5 py-0.5 font-mono text-[10px] text-[#374151]"
                      >
                        {cap}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="border-t border-[#F3F4F6] pt-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#6B7280]">
                    Permissions
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {selectedAgent.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="rounded-[3px] border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 font-mono text-[10px] text-[#1D4ED8]"
                      >
                        {perm}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {selectedTask && (
              <div className="mt-3 space-y-3 text-[12px]">
                <div>
                  <div className="font-mono font-semibold text-[#0B1220]">{selectedTask.task_key}</div>
                  <div className="text-[11px] text-[#6B7280]">{selectedTask.role_name}</div>
                </div>
                <dl className="grid grid-cols-2 gap-y-2 border-t border-[#F3F4F6] pt-2.5 text-[11px]">
                  <dt className="text-[#6B7280]">Status</dt>
                  <dd className="text-right font-mono text-[#0B1220]">{selectedTask.status}</dd>
                  <dt className="text-[#6B7280]">Attempt</dt>
                  <dd className="text-right font-mono text-[#0B1220]">
                    {selectedTask.attempt}/{selectedTask.max_attempts}
                  </dd>
                  <dt className="text-[#6B7280]">Recovery</dt>
                  <dd className="text-right font-mono text-[#0B1220]">{selectedTask.recovery_status}</dd>
                  <dt className="text-[#6B7280]">STAM Score</dt>
                  <dd className="text-right font-mono text-[#0B1220]">
                    {selectedTask.assignment_score !== null ? selectedTask.assignment_score.toFixed(3) : "—"}
                  </dd>
                </dl>
                <div className="border-t border-[#F3F4F6] pt-2.5">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[#6B7280]">
                    Assigned Agent
                  </div>
                  <div className="mt-1 font-mono text-[10.5px] text-[#0B1220]">
                    {selectedTask.assigned_agent_id ?? "unassigned"}
                  </div>
                </div>
                {selectedTask.failed_agent_ids.length > 0 && (
                  <div className="border-t border-[#F3F4F6] pt-2.5">
                    <div className="text-[10px] font-medium uppercase tracking-wider text-[#B91C1C]">
                      Excluded Failed Agents
                    </div>
                    <div className="mt-1 space-y-0.5 font-mono text-[10px] text-[#B91C1C]">
                      {selectedTask.failed_agent_ids.map((id) => (
                        <div key={id}>{id}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Footer Metadata & Legend */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] px-4 py-2 text-[10.5px] text-[#6B7280]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 bg-[#1D4ED8]" /> Owner / Active
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 bg-[#047857]" /> Available / Verified
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 bg-[#B45309]" /> Unavailable / Reassigned
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 bg-[#B91C1C]" /> Deactivated / Failed
          </span>
        </div>
        <span className="font-mono tabular-nums">
          {viewMode === "registry"
            ? `ELK layout · showing ${visibleAgents.length} / ${filteredAgents.length} matching (${agents.length} total)`
            : `ELK layout · ${activeWorkflow ? activeWorkflow.task_ref : "no workflow"} · motion ${motionEnabled ? "on" : "reduced"}`}
        </span>
      </div>
    </section>
  );
}
