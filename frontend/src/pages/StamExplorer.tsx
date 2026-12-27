import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Play } from "lucide-react";
import { api, type StamBenchmarkResult } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner, EmptyState, MetricTile, Panel, StatusBadge } from "../components/ui";

export function StamExplorer() {
  const { apiKey, isAuthenticated } = useAuth();
  const [trials, setTrials] = useState(50);
  const [agents, setAgents] = useState(20);
  const [roles, setRoles] = useState(4);
  const [bench, setBench] = useState<StamBenchmarkResult | null>(null);
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const benchMut = useMutation({
    mutationFn: () => api.runStamBenchmark({ trials, agents, roles, seed: 42 }, apiKey),
    onSuccess: (res) => {
      setErrMsg(null);
      setBench(res);
    },
    onError: (err: Error) => setErrMsg(err.message),
  });

  const previewMut = useMutation({
    mutationFn: () =>
      api.runStamPreview(
        {
          task_ref: `stam-ui-${Date.now()}`,
          title: "Invoice Reconciliation Explorer",
          roles: [
            {
              role_name: "normalizer",
              required_capabilities: ["invoice_normalization"],
              required_permissions: ["task.accept", "task.submit"],
            },
            {
              role_name: "reconciler",
              required_capabilities: ["invoice_reconciliation"],
              required_permissions: ["task.accept", "task.submit"],
            },
          ],
          algorithm: "hungarian",
        },
        apiKey
      ),
    onSuccess: (res) => {
      setErrMsg(null);
      setPreview(res);
    },
    onError: (err: Error) => setErrMsg(err.message),
  });

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold tracking-tight text-white">STAM Explorer</h1>
        <AuthRequiredBanner feature="live STAM discovery previews and Hungarian vs Greedy benchmarks" />
      </div>
    );
  }

  const chartData = bench
    ? [
        {
          metric: "Mean Suitability",
          Hungarian: bench.hungarian.mean_total_suitability_both_feasible,
          Greedy: bench.greedy.mean_total_suitability_both_feasible,
        },
        {
          metric: "Mean Latency (ms)",
          Hungarian: bench.hungarian.mean_latency_ms,
          Greedy: bench.greedy.mean_latency_ms,
        },
        {
          metric: "P95 Latency (ms)",
          Hungarian: bench.hungarian.p95_latency_ms,
          Greedy: bench.greedy.p95_latency_ms,
        },
      ]
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">STAM Explorer</h1>
          <p className="text-xs text-[#9ca3af]">
            Eligibility filtering, weighted suitability scoring, Hungarian optimal assignment, and live benchmarks.
          </p>
        </div>
        {bench && <StatusBadge tone="info">{bench.config.matcher_backend}</StatusBadge>}
      </div>

      {errMsg && (
        <div className="rounded border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-2 font-mono text-[11px] text-[#f87171]">
          {errMsg}
        </div>
      )}

      <Panel
        title="Hungarian vs Greedy Benchmark"
        actions={
          <button
            type="button"
            disabled={benchMut.isPending}
            onClick={() => benchMut.mutate()}
            className="inline-flex items-center gap-1.5 rounded bg-[#3b82f6] px-3 py-1 text-xs font-medium text-white hover:bg-[#2563eb] disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-3 w-3" />
            {benchMut.isPending ? "Running..." : "Run Benchmark"}
          </button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-[11px] text-[#9ca3af]">
            Trials
            <input
              type="number"
              min={5}
              max={200}
              value={trials}
              onChange={(e) => setTrials(Number(e.target.value))}
              className="mt-1 w-full rounded border border-[#242a35] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white"
            />
          </label>
          <label className="block text-[11px] text-[#9ca3af]">
            Synthetic Agents
            <input
              type="number"
              min={4}
              max={60}
              value={agents}
              onChange={(e) => setAgents(Number(e.target.value))}
              className="mt-1 w-full rounded border border-[#242a35] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white"
            />
          </label>
          <label className="block text-[11px] text-[#9ca3af]">
            Roles per Task
            <input
              type="number"
              min={2}
              max={8}
              value={roles}
              onChange={(e) => setRoles(Number(e.target.value))}
              className="mt-1 w-full rounded border border-[#242a35] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white"
            />
          </label>
        </div>

        {bench && (
          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <MetricTile label="Hungarian Wins (Score)" value={bench.comparison.hungarian_wins_score} />
              <MetricTile label="Greedy Wins (Score)" value={bench.comparison.greedy_wins_score} />
              <MetricTile label="Mean Advantage" value={`+${bench.comparison.mean_score_advantage_hungarian.toFixed(4)}`} />
              <MetricTile label="Max Advantage" value={`+${bench.comparison.max_score_advantage_hungarian.toFixed(4)}`} />
            </div>
            <div className="h-56 rounded border border-[#242a35] bg-[#0b0d10] p-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2530" />
                  <XAxis dataKey="metric" stroke="#6b7280" fontSize={11} />
                  <YAxis stroke="#6b7280" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#111419",
                      border: "1px solid #242a35",
                      fontSize: 11,
                    }}
                  />
                  <Bar dataKey="Hungarian" fill="#3b82f6" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Greedy" fill="#4b5563" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </Panel>

      <Panel
        title="Live Registry Discovery & Assignment Preview"
        actions={
          <button
            type="button"
            disabled={previewMut.isPending}
            onClick={() => previewMut.mutate()}
            className="rounded border border-[#242a35] bg-[#161a21] px-3 py-1 text-xs font-medium text-[#e5e7eb] hover:border-[#3b82f6] disabled:opacity-50 cursor-pointer"
          >
            {previewMut.isPending ? "Evaluating..." : "Run Live Preview"}
          </button>
        }
      >
        {!preview ? (
          <EmptyState message="Run a live preview to inspect score breakdowns, exclusions, and Hungarian assignment matrix on the current registry." />
        ) : (
          <pre className="max-h-96 overflow-auto rounded border border-[#242a35] bg-[#0b0d10] p-3 font-mono text-[10px] text-[#9ca3af]">
            {JSON.stringify(preview, null, 2)}
          </pre>
        )}
      </Panel>
    </div>
  );
}
