import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, type AgentProfile } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { EmptyState, Panel, StatusBadge } from "../components/ui";

export function AgentRegistry() {
  const { apiKey, isAuthenticated, setAuthModalOpen } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: api.listAgents,
    refetchInterval: 10000,
  });

  const availMut = useMutation({
    mutationFn: (vars: { id: string; available: boolean; workload: number }) =>
      api.updateAvailability(vars.id, vars.available, vars.workload, apiKey),
    onSuccess: () => {
      setFeedback("Agent availability updated.");
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => setFeedback(`Error: ${err.message}`),
  });

  const deactMut = useMutation({
    mutationFn: (id: string) => api.deactivateAgent(id, apiKey),
    onSuccess: () => {
      setFeedback("Agent deactivated.");
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => setFeedback(`Error: ${err.message}`),
  });

  const filtered = (agentsQ.data ?? []).filter((a: AgentProfile) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.role.toLowerCase().includes(q) ||
      a.id.toLowerCase().includes(q) ||
      a.capabilities.some((c) => c.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Agent Registry
          </h1>
          <p className="text-xs text-[#9ca3af]">
            Registered profiles, Ed25519 key fingerprints, capabilities, permissions, and availability.
          </p>
        </div>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter name, role, capability..."
          className="w-64 rounded-md border border-[#242a35] bg-[#111419] px-3 py-1.5 text-xs text-[#e5e7eb] outline-none focus:border-[#3b82f6]"
        />
      </div>

      {feedback && (
        <div className="rounded border border-[#242a35] bg-[#161a21] px-3 py-2 font-mono text-[11px] text-[#e5e7eb]">
          {feedback}
        </div>
      )}

      <Panel title={`Agents (${filtered.length})`}>
        {agentsQ.isLoading ? (
          <EmptyState message="Loading agent registry..." />
        ) : filtered.length === 0 ? (
          <EmptyState message="No matching agents found." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-[#242a35] text-[10px] uppercase tracking-wider text-[#6b7280]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Agent</th>
                  <th className="py-2 pr-3 font-medium">Role</th>
                  <th className="py-2 pr-3 font-medium">Capabilities</th>
                  <th className="py-2 pr-3 font-medium">Key Fingerprint</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Workload</th>
                  <th className="py-2 text-right font-medium">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242a35]">
                {filtered.map((a) => (
                  <tr key={a.id} className="hover:bg-[#161a21]/60">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-white">{a.name}</div>
                      <div className="font-mono text-[10px] text-[#6b7280]">{a.id}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-[#9ca3af]">{a.role}</td>
                    <td className="py-2.5 pr-3">
                      <div className="flex max-w-[260px] flex-wrap gap-1">
                        {a.capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="rounded border border-[#242a35] bg-[#0b0d10] px-1.5 py-0.5 font-mono text-[10px] text-[#9ca3af]"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[10px] text-[#6b7280]">
                      {a.key_fingerprint ?? "none"}
                    </td>
                    <td className="py-2.5 pr-3">
                      {!a.is_active ? (
                        <StatusBadge tone="crit">Deactivated</StatusBadge>
                      ) : a.is_available ? (
                        <StatusBadge tone="ok">Available</StatusBadge>
                      ) : (
                        <StatusBadge tone="warn">Unavailable</StatusBadge>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] tabular-nums text-[#9ca3af]">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded bg-[#242a35]">
                          <div
                            className="h-full bg-[#3b82f6]"
                            style={{ width: `${Math.round(a.current_workload * 100)}%` }}
                          />
                        </div>
                        <span>{Math.round(a.current_workload * 100)}%</span>
                      </div>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/trust?agent=${a.id}`}
                          className="rounded border border-[#242a35] px-2 py-1 text-[10px] text-[#9ca3af] hover:bg-[#161a21] hover:text-white"
                        >
                          Trust
                        </Link>
                        {a.is_active && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                if (!isAuthenticated) {
                                  setAuthModalOpen(true);
                                  return;
                                }
                                availMut.mutate({
                                  id: a.id,
                                  available: !a.is_available,
                                  workload: a.current_workload,
                                });
                              }}
                              className="rounded border border-[#242a35] px-2 py-1 text-[10px] text-[#9ca3af] hover:bg-[#161a21] hover:text-white cursor-pointer"
                            >
                              {a.is_available ? "Pause" : "Resume"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (!isAuthenticated) {
                                  setAuthModalOpen(true);
                                  return;
                                }
                                if (window.confirm(`Deactivate agent '${a.name}'? This blocks future auth and tasks.`)) {
                                  deactMut.mutate(a.id);
                                }
                              }}
                              className="rounded border border-[#ef4444]/30 px-2 py-1 text-[10px] text-[#f87171] hover:bg-[#ef4444]/10 cursor-pointer"
                            >
                              Deactivate
                            </button>
                          </>
                        )}
                      </div>
                    </td>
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
