import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner, EmptyState, Panel } from "../components/ui";

export function AuditCenter() {
  const { apiKey, isAuthenticated } = useAuth();
  const [eventTypeFilter, setEventTypeFilter] = useState("");
  const [search, setSearch] = useState("");

  const auditQ = useQuery({
    queryKey: ["audit-events", apiKey, eventTypeFilter],
    queryFn: () =>
      api.listAuditEvents(apiKey, {
        event_type: eventTypeFilter.trim() || undefined,
        limit: 200,
      }),
    enabled: isAuthenticated,
    refetchInterval: 10000,
  });

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold tracking-tight text-white">Audit Center</h1>
        <AuthRequiredBanner feature="searching and filtering append-only audit logs" />
      </div>
    );
  }

  const rows = (auditQ.data ?? []).filter((e) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      e.event_type.toLowerCase().includes(q) ||
      e.actor_id.toLowerCase().includes(q) ||
      (e.target_id ?? "").toLowerCase().includes(q) ||
      (e.reason ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">Audit Center</h1>
          <p className="text-xs text-[#9ca3af]">
            Append-only log of registration, cryptographic auth, STAM assignments, trust transitions, and attack blocks.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={eventTypeFilter}
            onChange={(e) => setEventTypeFilter(e.target.value)}
            placeholder="Exact event_type (optional)"
            className="w-52 rounded-md border border-[#242a35] bg-[#111419] px-3 py-1.5 font-mono text-xs text-white outline-none focus:border-[#3b82f6]"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actor, target, reason..."
            className="w-56 rounded-md border border-[#242a35] bg-[#111419] px-3 py-1.5 text-xs text-white outline-none focus:border-[#3b82f6]"
          />
        </div>
      </div>

      <Panel title={`Audit Events (${rows.length})`}>
        {auditQ.isLoading ? (
          <EmptyState message="Loading audit events..." />
        ) : rows.length === 0 ? (
          <EmptyState message="No audit events match your filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-[#242a35] text-[10px] uppercase tracking-wider text-[#6b7280]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Time</th>
                  <th className="py-2 pr-3 font-medium">Event Type</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Target</th>
                  <th className="py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242a35]">
                {rows.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#161a21]/60">
                    <td className="py-2 pr-3 whitespace-nowrap font-mono text-[10px] text-[#6b7280] tabular-nums">
                      {new Date(ev.created_at).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap font-mono text-[10px] text-[#60a5fa]">
                      {ev.event_type}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[10px] text-[#e5e7eb]">{ev.actor_id}</td>
                    <td className="py-2 pr-3 font-mono text-[10px] text-[#9ca3af]">{ev.target_id ?? "—"}</td>
                    <td className="py-2 text-[#9ca3af]">{ev.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
