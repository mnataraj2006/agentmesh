import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AgentTopology } from "../components/topology/AgentTopology";

function timelineDotColor(eventType: string): string {
  if (
    eventType.includes("attack") ||
    eventType.includes("forged") ||
    eventType.includes("rejected") ||
    eventType.includes("failure") ||
    eventType.includes("cancelled")
  ) {
    return "bg-[#B91C1C]";
  }
  if (
    eventType.includes("verified") ||
    eventType.includes("completed") ||
    eventType.includes("recovered")
  ) {
    return "bg-[#047857]";
  }
  if (eventType.includes("reassigned") || eventType.includes("timed_out")) {
    return "bg-[#B45309]";
  }
  return "bg-[#1D4ED8]";
}

export function NetworkOverview() {
  const { apiKey, isAuthenticated, clearApiKey } = useAuth();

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
    <div className="flex min-h-0 flex-col gap-4 lg:h-full">
      <div className="flex shrink-0 flex-wrap items-baseline justify-between gap-2">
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
      <div className="grid shrink-0 grid-cols-2 divide-y divide-[#E5E7EB] border border-[#E5E7EB] bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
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

      {/* Signature ELK.js Interactive Topology + Event Timeline */}
      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-12">
        <div className="flex min-h-[400px] min-w-0 flex-col xl:col-span-8 xl:min-h-0 2xl:col-span-9">
          <AgentTopology
            agents={agents}
            workflows={workflows}
            isLoading={agentsQ.isLoading}
            isError={agentsQ.isError}
          />
        </div>

        <section className="flex min-h-[260px] min-w-0 flex-col border border-[#E5E7EB] bg-white xl:col-span-4 xl:min-h-0 2xl:col-span-3">
          <div className="flex shrink-0 items-center justify-between border-b border-[#E5E7EB] px-4 py-2.5">
            <h2 className="text-[12.5px] font-semibold text-[#0B1220]">
              Event Timeline
            </h2>
            {isAuthenticated && !auditQ.isLoading && !auditQ.isError && (
              <span className="font-mono text-[10.5px] text-[#6B7280] tabular-nums">
                {auditQ.data?.length ?? 0}
              </span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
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
