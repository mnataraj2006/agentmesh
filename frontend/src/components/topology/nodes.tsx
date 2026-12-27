import {
  BaseEdge,
  getBezierPath,
  Handle,
  Position,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Check, ChevronDown, ChevronRight, ShieldAlert } from "lucide-react";

export type OwnerClusterData = {
  ownerKey: string;
  agentCount: number;
  activeCount: number;
  collapsed: boolean;
  onToggle: (ownerKey: string) => void;
  dimmed?: boolean;
  width?: number;
  height?: number;
};

export type AgentNodeData = {
  agentId: string;
  name: string;
  role: string;
  isActive: boolean;
  isAvailable: boolean;
  workloadPct: number;
  trustMean: number | null;
  trustColdStart: boolean;
  hasPublicKey: boolean;
  isSelected?: boolean;
  isDimmed?: boolean;
  eventPulse?: "discovery" | "executing" | "attack" | "reassigned" | "verified" | null;
  width?: number;
  height?: number;
};

export type TaskFlowNodeData = {
  taskKey: string;
  roleName: string;
  agentId: string | null;
  agentName: string;
  status: string;
  attempt: number;
  maxAttempts: number;
  recoveryStatus: string;
  assignmentScore: number | null;
  isSelected?: boolean;
  isDimmed?: boolean;
  width?: number;
  height?: number;
};

export type TaskFlowEdgeData = {
  state: "pending" | "active" | "verified" | "reassigned" | "failed";
  motionEnabled: boolean;
  highlighted?: boolean;
};

export function OwnerClusterNode({ data }: NodeProps<Node<OwnerClusterData>>) {
  return (
    <div
      className={`w-[228px] rounded-[4px] border border-[#D1D5DB] border-l-2 border-l-[#1D4ED8] bg-white px-3.5 py-2.5 transition ${
        data.dimmed ? "opacity-30" : "opacity-100"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wider text-[#1D4ED8]">
          Owner cluster
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            data.onToggle(data.ownerKey);
          }}
          className="inline-flex items-center gap-0.5 rounded-[3px] border border-[#E5E7EB] px-1.5 py-0.5 text-[10px] text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#0B1220] cursor-pointer"
          aria-label={data.collapsed ? `Expand ${data.ownerKey}` : `Collapse ${data.ownerKey}`}
        >
          {data.collapsed ? (
            <>
              <ChevronRight className="h-3 w-3" /> Expand
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" /> Hide
            </>
          )}
        </button>
      </div>
      <div className="mt-1 truncate font-mono text-[11.5px] font-medium text-[#0B1220]">
        {data.ownerKey}
      </div>
      <div className="mt-1.5 border-t border-[#F3F4F6] pt-1.5 text-[10.5px] text-[#6B7280] tabular-nums">
        {data.activeCount}/{data.agentCount} active{data.collapsed ? " (collapsed)" : ""}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-1.5 !w-1.5 !rounded-[1px] !border-white !bg-[#1D4ED8]"
      />
    </div>
  );
}

export function AgentTopologyNode({ data }: NodeProps<Node<AgentNodeData>>) {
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

  const pulseClass =
    data.eventPulse === "discovery"
      ? "am-pulse-discovery"
      : data.eventPulse === "executing"
        ? "am-pulse-executing"
        : data.eventPulse === "attack"
          ? "am-pulse-attack"
          : data.eventPulse === "reassigned"
            ? "am-pulse-reassigned"
            : "";

  const selectedRing = data.isSelected
    ? "border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20"
    : "border-[#E5E7EB] hover:border-[#D1D5DB]";

  return (
    <div
      className={`am-node-enter w-[244px] rounded-[4px] border border-l-2 bg-white px-3.5 py-2.5 transition ${accent} ${selectedRing} ${pulseClass} ${
        data.isDimmed ? "opacity-25" : !data.isActive ? "opacity-75" : "opacity-100"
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
      <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[#6B7280]">
        <span className="truncate">{data.role}</span>
        <span className="shrink-0 font-mono text-[10px] text-[#9CA3AF]">
          {data.trustMean !== null ? `T:${data.trustMean.toFixed(2)}` : "T:—"}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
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
      <Handle
        type="source"
        position={Position.Right}
        className="!h-1.5 !w-1.5 !rounded-[1px] !border-white !bg-[#9CA3AF]"
      />
    </div>
  );
}

export function TaskFlowNode({ data }: NodeProps<Node<TaskFlowNodeData>>) {
  const isCompleted = data.status === "completed";
  const isFailed = data.status === "failed" || data.status === "timed_out" || data.status === "cancelled";
  const isActive = data.status === "running" || data.status === "accepted" || data.status === "assigned";
  const isRecovered = data.recoveryStatus === "recovered" || data.recoveryStatus === "reassigned";

  const accent = isCompleted
    ? "border-l-[#047857]"
    : isFailed
      ? "border-l-[#B91C1C]"
      : isRecovered
        ? "border-l-[#B45309]"
        : isActive
          ? "border-l-[#1D4ED8]"
          : "border-l-[#9CA3AF]";

  const pulseClass = isFailed
    ? "am-pulse-attack"
    : isActive
      ? "am-pulse-executing"
      : isRecovered
        ? "am-pulse-reassigned"
        : "";

  const selectedRing = data.isSelected
    ? "border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20"
    : "border-[#E5E7EB]";

  return (
    <div
      className={`am-node-enter w-[244px] rounded-[4px] border border-l-2 bg-white px-3.5 py-2.5 transition ${accent} ${selectedRing} ${pulseClass} ${
        data.isDimmed ? "opacity-25" : "opacity-100"
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-1.5 !w-1.5 !rounded-[1px] !border-white !bg-[#9CA3AF]"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[11.5px] font-medium text-[#0B1220]">
          {data.taskKey}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-[#4B5563]">
          {isCompleted && <Check className="h-3 w-3 text-[#047857]" />}
          {isFailed && <ShieldAlert className="h-3 w-3 text-[#B91C1C]" />}
          {data.status}
        </span>
      </div>
      <div className="mt-1 truncate text-[11.5px] text-[#374151]">
        {data.agentName}
      </div>
      <div className="mt-1.5 flex items-center justify-between border-t border-[#F3F4F6] pt-1 font-mono text-[10px] text-[#6B7280] tabular-nums">
        <span>
          att {data.attempt}/{data.maxAttempts}
        </span>
        <span>
          {data.assignmentScore !== null ? `STAM ${data.assignmentScore.toFixed(2)}` : data.roleName}
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!h-1.5 !w-1.5 !rounded-[1px] !border-white !bg-[#9CA3AF]"
      />
    </div>
  );
}

/**
 * Ownership edge (Registry View): ALWAYS static, subtle dashed slate.
 * Never animated so ownership is never misrepresented as communication.
 */
export function OwnershipEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
}: EdgeProps) {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  return (
    <BaseEdge
      id={id}
      path={edgePath}
      style={{
        stroke: "#CBD5E1",
        strokeWidth: 1.2,
        strokeDasharray: "4 4",
        ...style,
      }}
    />
  );
}

/**
 * Task communication edge (Live Collaboration View): animated particle ONLY on
 * genuinely active workflow connections, settling into verified emerald on completion.
 */
export function TaskFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<Edge<TaskFlowEdgeData>>) {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  const state = data?.state ?? "pending";
  const motionEnabled = data?.motionEnabled ?? true;

  const strokeColor =
    state === "verified"
      ? "#047857"
      : state === "active"
        ? "#1D4ED8"
        : state === "reassigned"
          ? "#B45309"
          : state === "failed"
            ? "#B91C1C"
            : "#CBD5E1";

  const showParticle = motionEnabled && (state === "active" || state === "reassigned");

  return (
    <g>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: data?.highlighted ? 2.4 : state === "pending" ? 1.25 : 1.75,
          strokeDasharray: state === "reassigned" ? "5 4" : undefined,
        }}
      />
      {showParticle && (
        <circle r="3.5" fill={strokeColor}>
          <animateMotion dur="1.6s" repeatCount="indefinite" path={edgePath} />
        </circle>
      )}
    </g>
  );
}

export const TOPOLOGY_NODE_TYPES = {
  ownerCluster: OwnerClusterNode,
  agentNode: AgentTopologyNode,
  taskFlow: TaskFlowNode,
};

export const TOPOLOGY_EDGE_TYPES = {
  ownership: OwnershipEdge,
  taskFlow: TaskFlowEdge,
};
