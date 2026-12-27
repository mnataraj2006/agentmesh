import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import { api, type AgentProfile } from "../lib/api";
import { useAuth } from "../context/AuthContext";

type StatusFilter = "all" | "available" | "unavailable" | "deactivated";
type SortKey = "name" | "role" | "status" | "workload";
type SortDir = "asc" | "desc";

function shortFingerprint(fp: string | null): string {
  if (!fp) return "none";
  if (fp.length <= 14) return fp;
  return `${fp.slice(0, 8)}…${fp.slice(-6)}`;
}

function statusRank(a: AgentProfile): number {
  if (!a.is_active) return 0;
  if (!a.is_available) return 1;
  return 2;
}

export function AgentRegistry() {
  const { apiKey, ownerId, isAuthenticated, setAuthModalOpen } = useAuth();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [roleFilter, setRoleFilter] = useState("all");
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [menuAgentId, setMenuAgentId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: api.listAgents,
    refetchInterval: 10000,
  });

  const trustQ = useQuery({
    queryKey: ["trust", selectedAgentId, apiKey],
    queryFn: () => api.getTrust(selectedAgentId!, apiKey),
    enabled: isAuthenticated && Boolean(selectedAgentId),
  });

  const evidenceQ = useQuery({
    queryKey: ["trust-evidence", selectedAgentId, apiKey],
    queryFn: () => api.getTrustEvidence(selectedAgentId!, apiKey),
    enabled: isAuthenticated && Boolean(selectedAgentId),
  });

  const availMut = useMutation({
    mutationFn: (vars: { id: string; available: boolean; workload: number }) =>
      api.updateAvailability(vars.id, vars.available, vars.workload, apiKey),
    onSuccess: (_data, vars) => {
      setFeedback({
        tone: "ok",
        text: `Agent ${vars.available ? "resumed (available)" : "paused (unavailable)"}.`,
      });
      setMenuAgentId(null);
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => setFeedback({ tone: "error", text: err.message }),
  });

  const deactMut = useMutation({
    mutationFn: (id: string) => api.deactivateAgent(id, apiKey),
    onSuccess: () => {
      setFeedback({ tone: "ok", text: "Agent deactivated." });
      setMenuAgentId(null);
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => setFeedback({ tone: "error", text: err.message }),
  });

  const agents = agentsQ.data ?? [];

  const uniqueRoles = useMemo(
    () => Array.from(new Set(agents.map((a) => a.role))).sort(),
    [agents]
  );

  const uniqueOwners = useMemo(
    () =>
      Array.from(
        new Map(agents.map((a) => [a.owner_id ?? a.owner, a.owner])).entries()
      ).sort((a, b) => a[1].localeCompare(b[1])),
    [agents]
  );

  const effectiveScope: "mine" | "all" = isAuthenticated ? scope : "all";

  const processed = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = agents.filter((a) => {
      if (effectiveScope === "mine" && ownerId && a.owner_id !== ownerId) return false;
      if (roleFilter !== "all" && a.role !== roleFilter) return false;
      const oKey = a.owner_id ?? a.owner;
      if (ownerFilter !== "all" && oKey !== ownerFilter) return false;
      if (statusFilter === "available" && (!a.is_active || !a.is_available)) return false;
      if (statusFilter === "unavailable" && (!a.is_active || a.is_available)) return false;
      if (statusFilter === "deactivated" && a.is_active) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        a.owner.toLowerCase().includes(q) ||
        oKey.toLowerCase().includes(q) ||
        a.capabilities.some((c) => c.toLowerCase().includes(q))
      );
    });

    filtered.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") cmp = a.name.localeCompare(b.name);
      else if (sortKey === "role") cmp = a.role.localeCompare(b.role);
      else if (sortKey === "status") cmp = statusRank(a) - statusRank(b);
      else if (sortKey === "workload") cmp = a.current_workload - b.current_workload;
      return sortDir === "asc" ? cmp : -cmp;
    });

    return filtered;
  }, [agents, effectiveScope, ownerId, search, roleFilter, ownerFilter, statusFilter, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(processed.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = processed.slice((safePage - 1) * pageSize, safePage * pageSize);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? null,
    [agents, selectedAgentId]
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
    setPage(1);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 text-[#9CA3AF]" />;
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-[#1D4ED8]" />
    ) : (
      <ArrowDown className="h-3 w-3 text-[#1D4ED8]" />
    );
  };

  const copyText = (value: string, id: string) => {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    });
  };

  const canManageAgent = (agent: AgentProfile): boolean =>
    isAuthenticated && Boolean(ownerId) && agent.owner_id === ownerId;

  return (
    <div
      className="flex min-h-0 flex-col gap-3 lg:h-full"
      onClick={() => {
        if (menuAgentId) setMenuAgentId(null);
      }}
    >
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[18px] font-semibold tracking-tight text-[#0B1220]">
            Agent Registry
          </h1>
          <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
            {agentsQ.isLoading
              ? "loading..."
              : agentsQ.isError
                ? "unavailable"
                : `${processed.length} / ${agents.length} agents`}
          </span>
        </div>
        {!isAuthenticated && (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="text-[11.5px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
          >
            Connect owner key to manage owned agents
          </button>
        )}
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          className={`flex shrink-0 items-center justify-between border px-3 py-2 text-[12px] ${
            feedback.tone === "error"
              ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
              : "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Split: Table + Optional Details Side Panel */}
      <div className="flex min-h-0 flex-1 gap-4">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col border border-[#E5E7EB] bg-white">
          {/* Flat Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#E5E7EB] px-4 py-2.5">
            {isAuthenticated && (
              <div className="inline-flex rounded-[4px] border border-[#D1D5DB] bg-[#F8F9FB] p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => {
                    setScope("mine");
                    setOwnerFilter("all");
                    setPage(1);
                  }}
                  className={`rounded-[3px] px-2.5 py-1 font-medium transition cursor-pointer ${
                    effectiveScope === "mine"
                      ? "bg-white text-[#0B1220] shadow-xs"
                      : "text-[#6B7280] hover:text-[#0B1220]"
                  }`}
                >
                  My Agents
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScope("all");
                    setPage(1);
                  }}
                  className={`rounded-[3px] px-2.5 py-1 font-medium transition cursor-pointer ${
                    effectiveScope === "all"
                      ? "bg-white text-[#0B1220] shadow-xs"
                      : "text-[#6B7280] hover:text-[#0B1220]"
                  }`}
                >
                  All Network Agents
                </button>
              </div>
            )}

            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, ID, role, capability..."
                className="w-full rounded-[4px] border border-[#D1D5DB] bg-white py-1.5 pl-8 pr-2.5 text-[12px] text-[#0B1220] placeholder-[#9CA3AF] outline-none focus:border-[#1D4ED8]"
              />
            </div>

            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-[4px] border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-[12px] text-[#374151] outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">All roles</option>
              {uniqueRoles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by owner"
              value={ownerFilter}
              onChange={(e) => {
                setOwnerFilter(e.target.value);
                setScope("all");
                setPage(1);
              }}
              className="max-w-[180px] rounded-[4px] border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-[12px] text-[#374151] outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">All owners</option>
              {uniqueOwners.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as StatusFilter);
                setPage(1);
              }}
              className="rounded-[4px] border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-[12px] text-[#374151] outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">All statuses</option>
              <option value="available">Available</option>
              <option value="unavailable">Unavailable</option>
              <option value="deactivated">Deactivated</option>
            </select>

            {(search || roleFilter !== "all" || ownerFilter !== "all" || statusFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setRoleFilter("all");
                  setOwnerFilter("all");
                  setStatusFilter("all");
                  setPage(1);
                }}
                className="text-[11.5px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {/* Internally Scrollable Table */}
          <div className="min-h-0 flex-1 overflow-auto">
            {agentsQ.isLoading ? (
              <div className="flex h-48 items-center justify-center text-[12px] text-[#6B7280]">
                Loading agent registry...
              </div>
            ) : agentsQ.isError ? (
              <div className="flex h-48 items-center justify-center text-[12px] text-[#B91C1C]">
                Failed to load agents from backend API.
              </div>
            ) : pageRows.length === 0 ? (
              <div className="flex h-48 items-center justify-center text-[12px] text-[#6B7280]">
                No agents match the active filters.
              </div>
            ) : (
              <table className="w-full min-w-[820px] border-collapse text-left">
                <thead className="sticky top-0 z-10 border-b border-[#E5E7EB] bg-[#F8F9FB] text-[10.5px] font-medium uppercase tracking-wider text-[#6B7280]">
                  <tr>
                    <th className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort("name")}
                        className="inline-flex items-center gap-1 hover:text-[#0B1220] cursor-pointer"
                      >
                        Agent {renderSortIcon("name")}
                      </button>
                    </th>
                    <th className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort("role")}
                        className="inline-flex items-center gap-1 hover:text-[#0B1220] cursor-pointer"
                      >
                        Role {renderSortIcon("role")}
                      </button>
                    </th>
                    <th className="px-3 py-2.5">Capabilities</th>
                    <th className="px-3 py-2.5">Key Fingerprint</th>
                    <th className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort("status")}
                        className="inline-flex items-center gap-1 hover:text-[#0B1220] cursor-pointer"
                      >
                        Status {renderSortIcon("status")}
                      </button>
                    </th>
                    <th className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort("workload")}
                        className="inline-flex items-center gap-1 hover:text-[#0B1220] cursor-pointer"
                      >
                        Workload {renderSortIcon("workload")}
                      </button>
                    </th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB] text-[12.5px]">
                  {pageRows.map((a) => {
                    const isSelected = a.id === selectedAgentId;
                    const manageable = canManageAgent(a);
                    const dotColor = !a.is_active
                      ? "bg-[#B91C1C]"
                      : a.is_available
                        ? "bg-[#047857]"
                        : "bg-[#B45309]";
                    const statusLabel = !a.is_active
                      ? "Deactivated"
                      : a.is_available
                        ? "Available"
                        : "Unavailable";

                    return (
                      <tr
                        key={a.id}
                        onClick={() => setSelectedAgentId(a.id)}
                        className={`transition cursor-pointer ${
                          isSelected ? "bg-[#EFF6FF]/60" : "hover:bg-[#F8F9FB]"
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[#0B1220]">{a.name}</div>
                          <div className="font-mono text-[10.5px] text-[#6B7280]">{a.id}</div>
                        </td>
                        <td className="px-3 py-2.5 text-[#374151]">{a.role}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex max-w-[240px] flex-wrap gap-1">
                            {a.capabilities.slice(0, 2).map((cap) => (
                              <span
                                key={cap}
                                className="rounded-[3px] border border-[#E5E7EB] bg-[#F8F9FB] px-1.5 py-0.5 font-mono text-[10px] text-[#374151]"
                              >
                                {cap}
                              </span>
                            ))}
                            {a.capabilities.length > 2 && (
                              <span className="rounded-[3px] border border-[#E5E7EB] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#6B7280]">
                                +{a.capabilities.length - 2}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {a.key_fingerprint ? (
                            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[#4B5563]">
                              <span>{shortFingerprint(a.key_fingerprint)}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  copyText(a.key_fingerprint!, a.id);
                                }}
                                title="Copy full Ed25519 fingerprint"
                                aria-label={`Copy fingerprint for ${a.name}`}
                                className="rounded p-0.5 text-[#9CA3AF] hover:bg-[#F3F4F6] hover:text-[#0B1220] cursor-pointer"
                              >
                                {copiedId === a.id ? (
                                  <Check className="h-3 w-3 text-[#047857]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </span>
                          ) : (
                            <span className="font-mono text-[10.5px] text-[#9CA3AF]">none</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[#374151]">
                            <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
                            {statusLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="h-[3px] w-16 bg-[#E5E7EB]">
                              <div
                                className="h-full bg-[#1D4ED8]"
                                style={{ width: `${Math.round(a.current_workload * 100)}%` }}
                              />
                            </div>
                            <span className="font-mono text-[10.5px] text-[#4B5563] tabular-nums">
                              {Math.round(a.current_workload * 100)}%
                            </span>
                          </div>
                        </td>
                        <td
                          className="relative px-4 py-2.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setMenuAgentId((curr) => (curr === a.id ? null : a.id))
                            }
                            aria-label={`Actions for ${a.name}`}
                            className="inline-flex rounded-[4px] border border-transparent p-1 text-[#6B7280] hover:border-[#E5E7EB] hover:bg-[#F3F4F6] hover:text-[#0B1220] cursor-pointer"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>

                          {menuAgentId === a.id && (
                            <div className="absolute right-4 top-10 z-20 w-44 rounded-[4px] border border-[#D1D5DB] bg-white py-1 text-left text-[12px] shadow-md">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedAgentId(a.id);
                                  setMenuAgentId(null);
                                }}
                                className="block w-full px-3 py-1.5 text-[#0B1220] hover:bg-[#F8F9FB] cursor-pointer"
                              >
                                View details
                              </button>
                              <Link
                                to={`/trust?agent=${a.id}`}
                                className="block w-full px-3 py-1.5 text-[#0B1220] hover:bg-[#F8F9FB]"
                              >
                                Open Trust Center
                              </Link>
                              <div className="my-1 border-t border-[#E5E7EB]" />
                              {a.is_active && manageable ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      availMut.mutate({
                                        id: a.id,
                                        available: !a.is_available,
                                        workload: a.current_workload,
                                      })
                                    }
                                    className="block w-full px-3 py-1.5 text-[#0B1220] hover:bg-[#F8F9FB] cursor-pointer"
                                  >
                                    {a.is_available ? "Pause (unavailable)" : "Resume (available)"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          `Deactivate agent '${a.name}'? Future auth and tasks will be rejected.`
                                        )
                                      ) {
                                        deactMut.mutate(a.id);
                                      }
                                    }}
                                    className="block w-full px-3 py-1.5 text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                                  >
                                    Deactivate
                                  </button>
                                </>
                              ) : (
                                <div className="px-3 py-1.5 text-[10.5px] text-[#9CA3AF]">
                                  {!a.is_active
                                    ? "Agent is deactivated"
                                    : !isAuthenticated
                                      ? "Owner auth required"
                                      : "Owned by another account"}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination Footer */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] px-4 py-2 text-[11.5px] text-[#6B7280]">
            <div className="flex items-center gap-2">
              <span>Rows</span>
              <select
                aria-label="Rows per page"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="rounded-[4px] border border-[#D1D5DB] bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#0B1220]"
              >
                <option value={15}>15</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
              <span className="font-mono text-[11px] tabular-nums">
                {processed.length === 0
                  ? "0"
                  : `${(safePage - 1) * pageSize + 1}–${Math.min(
                      safePage * pageSize,
                      processed.length
                    )}`}{" "}
                of {processed.length}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] hover:bg-[#F8F9FB] disabled:opacity-40 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 font-mono text-[11px] text-[#0B1220] tabular-nums">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center rounded-[4px] border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] text-[#374151] hover:bg-[#F8F9FB] disabled:opacity-40 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Agent Details Side Panel */}
        {selectedAgent && (
          <aside className="hidden w-80 shrink-0 flex-col border border-[#E5E7EB] bg-white lg:flex">
            <div className="flex shrink-0 items-center justify-between border-b border-[#E5E7EB] px-4 py-2.5">
              <span className="text-[12px] font-semibold text-[#0B1220]">
                Agent Details
              </span>
              <button
                type="button"
                onClick={() => setSelectedAgentId(null)}
                className="p-0.5 text-[#6B7280] hover:text-[#0B1220] cursor-pointer"
                aria-label="Close details panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4 text-[12px]">
              <div>
                <div className="text-[14px] font-semibold text-[#0B1220]">
                  {selectedAgent.name}
                </div>
                <div className="mt-0.5 font-mono text-[10.5px] text-[#6B7280]">
                  {selectedAgent.id}
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-y-2 border-t border-[#E5E7EB] pt-3 text-[11.5px]">
                <dt className="text-[#6B7280]">Role</dt>
                <dd className="text-right font-medium text-[#0B1220]">{selectedAgent.role}</dd>
                <dt className="text-[#6B7280]">Owner</dt>
                <dd className="text-right">
                  <div className="font-medium text-[#0B1220]">{selectedAgent.owner}</div>
                  {selectedAgent.owner_id && (
                    <div className="font-mono text-[9.5px] text-[#9CA3AF]">
                      {selectedAgent.owner_id}
                    </div>
                  )}
                </dd>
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
              </dl>

              <div className="border-t border-[#E5E7EB] pt-3">
                <div className="flex items-center justify-between text-[10.5px] font-medium uppercase tracking-wider text-[#6B7280]">
                  <span>Ed25519 Fingerprint</span>
                  {selectedAgent.key_fingerprint && (
                    <button
                      type="button"
                      onClick={() => copyText(selectedAgent.key_fingerprint!, `panel-${selectedAgent.id}`)}
                      className="inline-flex items-center gap-1 normal-case text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {copiedId === `panel-${selectedAgent.id}` ? "Copied" : "Copy"}
                    </button>
                  )}
                </div>
                <div className="mt-1 break-all font-mono text-[10.5px] text-[#374151]">
                  {selectedAgent.key_fingerprint ?? "none"}
                </div>
              </div>

              <div className="border-t border-[#E5E7EB] pt-3">
                <div className="text-[10.5px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Capabilities ({selectedAgent.capabilities.length})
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

              <div className="border-t border-[#E5E7EB] pt-3">
                <div className="text-[10.5px] font-medium uppercase tracking-wider text-[#6B7280]">
                  Permissions ({selectedAgent.permissions.length})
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

              <div className="border-t border-[#E5E7EB] pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-medium uppercase tracking-wider text-[#6B7280]">
                    Trust Evidence
                  </span>
                  <Link
                    to={`/trust?agent=${selectedAgent.id}`}
                    className="text-[11px] font-medium text-[#1D4ED8] hover:underline"
                  >
                    Full history
                  </Link>
                </div>

                {!isAuthenticated ? (
                  <p className="mt-1.5 text-[11.5px] text-[#6B7280]">
                    Connect owner key to inspect Beta reputation and receipts.
                  </p>
                ) : trustQ.isLoading ? (
                  <p className="mt-1.5 text-[11.5px] text-[#6B7280]">Loading trust state...</p>
                ) : trustQ.isError ? (
                  <p className="mt-1.5 text-[11.5px] text-[#B91C1C]">Failed to load trust state.</p>
                ) : trustQ.data ? (
                  <dl className="mt-2 grid grid-cols-2 gap-y-1.5 text-[11.5px]">
                    <dt className="text-[#6B7280]">Posterior mean</dt>
                    <dd className="text-right font-mono font-medium text-[#0B1220]">
                      {trustQ.data.posterior_mean.toFixed(3)}
                    </dd>
                    <dt className="text-[#6B7280]">Beta(α, β)</dt>
                    <dd className="text-right font-mono text-[#374151]">
                      ({trustQ.data.alpha}, {trustQ.data.beta})
                    </dd>
                    <dt className="text-[#6B7280]">Verified / Failed</dt>
                    <dd className="text-right font-mono text-[#374151]">
                      {trustQ.data.verified_successes} / {trustQ.data.attributable_failures}
                    </dd>
                    <dt className="text-[#6B7280]">Receipts</dt>
                    <dd className="text-right font-mono text-[#374151]">
                      {evidenceQ.data?.length ?? 0}
                    </dd>
                  </dl>
                ) : null}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
