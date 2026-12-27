import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner, EmptyState, MetricTile, Panel, StatusBadge } from "../components/ui";

export function TrustCenter() {
  const { apiKey, isAuthenticated } = useAuth();
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string>(searchParams.get("agent") ?? "");

  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: api.listAgents,
  });

  useEffect(() => {
    if (!selectedId && (agentsQ.data?.length ?? 0) > 0) {
      setSelectedId(agentsQ.data![0].id);
    }
  }, [agentsQ.data, selectedId]);

  const trustQ = useQuery({
    queryKey: ["trust", selectedId, apiKey],
    queryFn: () => api.getTrust(selectedId, apiKey),
    enabled: isAuthenticated && Boolean(selectedId),
  });

  const historyQ = useQuery({
    queryKey: ["trust-history", selectedId, apiKey],
    queryFn: () => api.getTrustHistory(selectedId, apiKey),
    enabled: isAuthenticated && Boolean(selectedId),
  });

  const evidenceQ = useQuery({
    queryKey: ["trust-evidence", selectedId, apiKey],
    queryFn: () => api.getTrustEvidence(selectedId, apiKey),
    enabled: isAuthenticated && Boolean(selectedId),
  });

  const feedbackQ = useQuery({
    queryKey: ["trust-feedback", selectedId, apiKey],
    queryFn: () => api.getTrustFeedback(selectedId, apiKey),
    enabled: isAuthenticated && Boolean(selectedId),
  });

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold tracking-tight text-white">Trust Center</h1>
        <AuthRequiredBanner feature="Beta-Bayesian reputation scores, credible intervals, receipts, and history" />
      </div>
    );
  }

  const trust = trustQ.data;
  const chartData = [
    { step: "Prior", mean: 0.5 },
    ...(historyQ.data ?? []).map((e, i) => ({
      step: `#${i + 1} (${e.outcome.replace("_", " ")})`,
      mean: e.posterior_mean_after,
    })),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">Trust Center</h1>
          <p className="text-xs text-[#9ca3af]">
            Beta(2, 2) Bayesian reputation, 90% SciPy credible intervals, SHA-256 outcome receipts, and audit-only peer notes.
          </p>
        </div>
        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="rounded-md border border-[#242a35] bg-[#111419] px-3 py-1.5 font-mono text-xs text-white"
        >
          {(agentsQ.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.id})
            </option>
          ))}
        </select>
      </div>

      {trust && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricTile
            label="Posterior Mean"
            value={trust.posterior_mean.toFixed(3)}
            sub={`Beta(${trust.alpha}, ${trust.beta}) · ${trust.is_cold_start ? "cold start" : "persisted"}`}
          />
          <MetricTile
            label="90% Credible Interval"
            value={`[${trust.ci_low.toFixed(2)}, ${trust.ci_high.toFixed(2)}]`}
            sub={`Confidence: ${(trust.confidence * 100).toFixed(1)}%`}
          />
          <MetricTile
            label="Verified Outcomes"
            value={`${trust.verified_successes} / ${trust.attributable_failures}`}
            sub="successes / attributable failures"
          />
          <MetricTile
            label="Infra Failures"
            value={trust.infra_failures}
            sub="unpenalized timeouts/cancels"
          />
        </div>
      )}

      <Panel title="Posterior Trust Progression">
        <div className="h-52 rounded border border-[#242a35] bg-[#0b0d10] p-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1f2530" />
              <XAxis dataKey="step" stroke="#6b7280" fontSize={10} />
              <YAxis domain={[0, 1]} stroke="#6b7280" fontSize={10} />
              <Tooltip
                contentStyle={{ backgroundColor: "#111419", border: "1px solid #242a35", fontSize: 11 }}
              />
              <Line type="monotone" dataKey="mean" stroke="#10b981" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={`Task Outcome Receipts (${evidenceQ.data?.length ?? 0})`}>
          {(evidenceQ.data ?? []).length === 0 ? (
            <EmptyState message="No receipts issued for this agent yet." />
          ) : (
            <div className="max-h-64 space-y-2 overflow-auto">
              {(evidenceQ.data ?? []).map((r) => (
                <div key={r.id} className="rounded border border-[#242a35] bg-[#0b0d10] p-2.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-white">{r.id} (att {r.attempt})</span>
                    <StatusBadge
                      tone={
                        r.verification_status === "verified_success"
                          ? "ok"
                          : r.verification_status === "attributable_failure"
                            ? "crit"
                            : "warn"
                      }
                    >
                      {r.verification_status}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 text-[#9ca3af]">{r.verdict_summary}</p>
                  <p className="mt-1 truncate font-mono text-[10px] text-[#6b7280]">
                    sha256: {r.result_hash}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={`Receipt-Gated Feedback (${feedbackQ.data?.length ?? 0})`}>
          {(feedbackQ.data ?? []).length === 0 ? (
            <EmptyState message="No peer feedback recorded. Remember: feedback never directly alters Beta trust." />
          ) : (
            <div className="max-h-64 space-y-2 overflow-auto">
              {(feedbackQ.data ?? []).map((f) => (
                <div key={f.id} className="rounded border border-[#242a35] bg-[#0b0d10] p-2.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-white">Rating: {f.rating}/5</span>
                    <StatusBadge tone="neutral">No Trust Effect</StatusBadge>
                  </div>
                  <p className="mt-1 text-[#9ca3af]">{f.comment || "No comment"}</p>
                  <p className="mt-1 font-mono text-[10px] text-[#6b7280]">
                    from {f.reviewer_agent_id} · receipt {f.receipt_id}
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
