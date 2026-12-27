import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, type AuditEvent } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner } from "../components/ui";

type AuditCategory = "Identity" | "Discovery" | "Workflow" | "Trust" | "Security";
type SortDir = "desc" | "asc";

const CATEGORIES: AuditCategory[] = ["Identity", "Discovery", "Workflow", "Trust", "Security"];

const CATEGORY_STYLES: Record<AuditCategory, { dot: string; badge: string }> = {
  Identity: {
    dot: "bg-blue-600",
    badge: "border-blue-200 bg-blue-50 text-blue-700",
  },
  Discovery: {
    dot: "bg-indigo-500",
    badge: "border-indigo-200 bg-indigo-50 text-indigo-700",
  },
  Workflow: {
    dot: "bg-emerald-600",
    badge: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  Trust: {
    dot: "bg-teal-600",
    badge: "border-teal-200 bg-teal-50 text-teal-700",
  },
  Security: {
    dot: "bg-amber-600",
    badge: "border-amber-200 bg-amber-50 text-amber-800",
  },
};

function categorizeEvent(eventType: string): AuditCategory {
  const et = eventType.toLowerCase();
  if (
    et.includes("attack") ||
    et.includes("security") ||
    et.includes("replay") ||
    et.includes("impersonat") ||
    et.includes("unauthorized") ||
    et.includes("forbidden") ||
    et.includes("spoof") ||
    et.includes("forged") ||
    et.includes("reject") ||
    et.includes("penalt") ||
    et.includes("recovery")
  ) {
    return "Security";
  }
  if (
    et.includes("trust") ||
    et.includes("receipt") ||
    et.includes("feedback") ||
    et.includes("review") ||
    et.includes("reputation") ||
    et.includes("verif")
  ) {
    return "Trust";
  }
  if (
    et.includes("discovery") ||
    et.includes("stam") ||
    et.includes("match") ||
    et.includes("team")
  ) {
    return "Discovery";
  }
  if (
    et.includes("workflow") ||
    et.includes("task") ||
    et.includes("result") ||
    et.includes("worker") ||
    et.includes("ws.") ||
    et.includes("assign")
  ) {
    return "Workflow";
  }
  return "Identity";
}

function humanizeEventType(eventType: string): string {
  return eventType
    .replace(/[._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : ""))
    .join(" ");
}

const SENSITIVE_KEY_RE =
  /(api[_-]?key|private[_-]?key|secret|password|token|signature|authorization|credential)/i;

function redactMetadata(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(redactMetadata);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactMetadata(v);
    }
  }
  return out;
}

function formatLocalTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function AuditCenter() {
  const { apiKey, isAuthenticated } = useAuth();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<AuditCategory | "all">("all");
  const [eventTypeFilter, setEventTypeFilter] = useState<string>("all");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [liveRefresh, setLiveRefresh] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const tzLabel = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Local";
    } catch {
      return "Local";
    }
  }, []);

  const auditQ = useQuery({
    queryKey: ["audit-events", apiKey],
    queryFn: () =>
      api.listAuditEvents(apiKey, {
        limit: 200,
      }),
    enabled: isAuthenticated,
    refetchInterval: liveRefresh ? 10000 : false,
  });

  const allEvents = auditQ.data ?? [];

  const availableEventTypes = useMemo(() => {
    const set = new Set<string>();
    for (const ev of allEvents) {
      if (categoryFilter === "all" || categorizeEvent(ev.event_type) === categoryFilter) {
        set.add(ev.event_type);
      }
    }
    return Array.from(set).sort();
  }, [allEvents, categoryFilter]);

  const categoryCounts = useMemo(() => {
    const counts: Record<AuditCategory, number> = {
      Identity: 0,
      Discovery: 0,
      Workflow: 0,
      Trust: 0,
      Security: 0,
    };
    for (const ev of allEvents) {
      counts[categorizeEvent(ev.event_type)] += 1;
    }
    return counts;
  }, [allEvents]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allEvents.filter((ev) => {
      const cat = categorizeEvent(ev.event_type);
      if (categoryFilter !== "all" && cat !== categoryFilter) return false;
      if (eventTypeFilter !== "all" && ev.event_type !== eventTypeFilter) return false;
      if (!q) return true;
      return (
        ev.id.toLowerCase().includes(q) ||
        ev.event_type.toLowerCase().includes(q) ||
        humanizeEventType(ev.event_type).toLowerCase().includes(q) ||
        ev.actor_id.toLowerCase().includes(q) ||
        (ev.target_id ?? "").toLowerCase().includes(q) ||
        (ev.reason ?? "").toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      return sortDir === "desc" ? tb - ta : ta - tb;
    });
    return list;
  }, [allEvents, categoryFilter, eventTypeFilter, search, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pageRows = filteredAndSorted.slice(startIdx, startIdx + pageSize);

  function copyValue(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  }

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">Audit Center</h1>
          <p className="text-xs text-slate-500">
            Append-only security event monitoring console for registration, cryptographic auth,
            STAM assignments, trust transitions, and attack blocks.
          </p>
        </div>
        <AuthRequiredBanner feature="searching and filtering append-only audit logs" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Pinned Header & Filters */}
      <div className="shrink-0 space-y-3 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900">Audit Center</h1>
              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                <ShieldCheck className="h-3 w-3 text-emerald-600" />
                Append-only
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                <Clock className="h-3 w-3 text-slate-400" />
                TZ: {tzLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Chronological security log of identity verification, STAM matching, workflows, trust
              updates, and blocked attacks.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLiveRefresh((v) => !v)}
              className={`inline-flex h-[32px] items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer ${
                liveRefresh
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
              }`}
            >
              {liveRefresh ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {liveRefresh ? "Live (10s)" : "Paused"}
            </button>
            <button
              type="button"
              onClick={() => void auditQ.refetch()}
              disabled={auditQ.isFetching}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-blue-400 hover:text-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${auditQ.isFetching ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Category Filter Strip + Search */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setCategoryFilter("all");
                setEventTypeFilter("all");
                setPage(1);
              }}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                categoryFilter === "all"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              All ({allEvents.length})
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategoryFilter(cat);
                  setEventTypeFilter("all");
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  categoryFilter === cat
                    ? "border border-slate-300 bg-slate-100 text-slate-900"
                    : "border border-transparent text-slate-600 hover:bg-slate-50"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${CATEGORY_STYLES[cat].dot}`} />
                {cat}
                <span className="font-mono text-[10px] text-slate-400">
                  {categoryCounts[cat]}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={eventTypeFilter}
              onChange={(e) => {
                setEventTypeFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              <option value="all">All event types</option>
              {availableEventTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search actor, target, reason…"
                className="w-56 rounded-md border border-slate-200 bg-slate-50 py-1 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Internal-Scrolling Table Panel */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                    className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-blue-700 cursor-pointer"
                  >
                    Timestamp
                    {sortDir === "desc" ? (
                      <ArrowDown className="h-3 w-3" />
                    ) : (
                      <ArrowUp className="h-3 w-3" />
                    )}
                  </button>
                </th>
                <th className="px-4 py-2.5">Event</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5">Target</th>
                <th className="px-4 py-2.5">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditQ.isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-16 text-center text-xs text-slate-500">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin text-blue-600" />
                    Loading audit log…
                  </td>
                </tr>
              ) : auditQ.error ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-xs text-red-600">
                    Failed to load audit events: {(auditQ.error as Error).message}
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-16 text-center text-xs text-slate-400">
                    <ScrollText className="mx-auto mb-1.5 h-6 w-6 text-slate-300" />
                    No audit events match your current filters.
                  </td>
                </tr>
              ) : (
                pageRows.map((ev) => {
                  const cat = categorizeEvent(ev.event_type);
                  const style = CATEGORY_STYLES[cat];
                  const isSel = selectedEvent?.id === ev.id;
                  return (
                    <tr
                      key={ev.id}
                      onClick={() => setSelectedEvent(ev)}
                      className={`cursor-pointer transition ${
                        isSel ? "bg-blue-50/70" : "hover:bg-slate-50"
                      }`}
                    >
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] tabular-nums text-slate-500">
                        {formatLocalTime(ev.created_at)}
                      </td>
                      <td className="px-4 py-2">
                        <div className="font-medium text-slate-900">
                          {humanizeEventType(ev.event_type)}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">{ev.event_type}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-[10px] font-medium ${style.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                          {cat}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-slate-800">
                        {ev.actor_id}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 font-mono text-[11px] text-slate-600">
                        {ev.target_id ?? "—"}
                      </td>
                      <td className="max-w-xs truncate px-4 py-2 text-[11px] text-slate-600">
                        {ev.reason ?? "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pinned Pagination & Count Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600">
          <div className="flex items-center gap-3">
            <span>
              Showing{" "}
              <strong className="font-mono text-slate-900 tabular-nums">
                {filteredAndSorted.length === 0 ? 0 : startIdx + 1}–
                {Math.min(startIdx + pageSize, filteredAndSorted.length)}
              </strong>{" "}
              of{" "}
              <strong className="font-mono text-slate-900 tabular-nums">
                {filteredAndSorted.length}
              </strong>{" "}
              matching{" "}
              <span className="text-slate-400">({allEvents.length} fetched, max 200)</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-slate-500">
              Rows
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
              >
                {[25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:border-blue-400 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 font-mono text-[11px] tabular-nums text-slate-700">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:border-blue-400 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Event Detail Drawer */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {humanizeEventType(selectedEvent.event_type)}
                </h2>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                  {selectedEvent.event_type}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-xs">
              <div className="flex items-center gap-2">
                {(() => {
                  const cat = categorizeEvent(selectedEvent.event_type);
                  return (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium ${CATEGORY_STYLES[cat].badge}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${CATEGORY_STYLES[cat].dot}`} />
                      {cat}
                    </span>
                  );
                })()}
                <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] text-slate-600">
                  Append-only record
                </span>
              </div>

              <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Event ID</span>
                  <div className="flex items-center gap-1.5 font-mono text-slate-800">
                    <span>{selectedEvent.id}</span>
                    <button
                      type="button"
                      onClick={() => copyValue("id", selectedEvent.id)}
                      className="text-blue-600 hover:text-blue-700 cursor-pointer"
                    >
                      {copiedKey === "id" ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Local Time ({tzLabel})</span>
                  <span className="font-mono text-slate-800">
                    {formatLocalTime(selectedEvent.created_at)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">UTC ISO</span>
                  <span className="font-mono text-[10px] text-slate-600">
                    {selectedEvent.created_at}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Actor ID</span>
                  <span className="font-mono text-slate-900">{selectedEvent.actor_id}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Target ID</span>
                  <span className="font-mono text-slate-800">
                    {selectedEvent.target_id ?? "—"}
                  </span>
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] font-semibold text-slate-700">Reason</div>
                <p className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700">
                  {selectedEvent.reason ?? "No reason recorded."}
                </p>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Redacted Metadata
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyValue(
                        "meta",
                        JSON.stringify(redactMetadata(selectedEvent.metadata), null, 2)
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    {copiedKey === "meta" ? (
                      <>
                        <Check className="h-3 w-3" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy JSON
                      </>
                    )}
                  </button>
                </div>
                <pre className="max-h-72 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[10px] leading-relaxed text-slate-700">
                  {JSON.stringify(redactMetadata(selectedEvent.metadata), null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
