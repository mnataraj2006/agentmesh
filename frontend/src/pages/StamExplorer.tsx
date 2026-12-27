import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FlaskConical,
  Loader2,
  Play,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import {
  api,
  type StamBenchmarkResult,
  type StamCandidateMatch,
  type StamExclusionRecord,
  type StamPreviewResponse,
  type StamRoleAssignment,
} from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner } from "../components/ui";

type TabId = "live" | "benchmark";
type PresetId = "invoice_3role" | "invoice_2role" | "infeasible_demo";

interface RolePreset {
  id: PresetId;
  label: string;
  title: string;
  roles: Array<{
    role_name: string;
    required_capabilities: string[];
    required_permissions: string[];
    min_capability_score?: number;
    min_trust_score?: number;
  }>;
}

const ROLE_PRESETS: RolePreset[] = [
  {
    id: "invoice_3role",
    label: "Invoice 3-Role (Norm · Recon · Verify)",
    title: "Invoice Reconciliation — 3-Role Team",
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
      {
        role_name: "verifier",
        required_capabilities: ["independent_verification"],
        required_permissions: ["task.verify"],
      },
    ],
  },
  {
    id: "invoice_2role",
    label: "Invoice 2-Role (Norm · Recon)",
    title: "Invoice Reconciliation — 2-Role Team",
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
  },
  {
    id: "infeasible_demo",
    label: "Infeasible Threshold Test (Trust ≥ 0.99)",
    title: "Infeasibility Check — Strict Trust Threshold",
    roles: [
      {
        role_name: "normalizer",
        required_capabilities: ["invoice_normalization"],
        required_permissions: ["task.accept", "task.submit"],
        min_trust_score: 0.99,
      },
      {
        role_name: "reconciler",
        required_capabilities: ["invoice_reconciliation"],
        required_permissions: ["task.accept", "task.submit"],
        min_trust_score: 0.99,
      },
    ],
  },
];

const DEFAULT_WEIGHTS = {
  capability: 0.5,
  trust: 0.25,
  availability: 0.15,
  workload: 0.1,
};

function heatCellStyle(score: number, isOptimal: boolean): React.CSSProperties {
  if (isOptimal) {
    return { backgroundColor: "#DCFCE7", color: "#065F46" };
  }
  const clamped = Math.max(0, Math.min(1, score));
  if (clamped >= 0.8) return { backgroundColor: "#BFDBFE", color: "#1E3A8A" };
  if (clamped >= 0.65) return { backgroundColor: "#DBEAFE", color: "#1E40AF" };
  if (clamped >= 0.5) return { backgroundColor: "#EFF6FF", color: "#1D4ED8" };
  return { backgroundColor: "#F8FAFC", color: "#475569" };
}

function pct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

function normalizeWeights(w: typeof DEFAULT_WEIGHTS) {
  const sum = w.capability + w.trust + w.availability + w.workload;
  if (sum <= 0) return { capability: 0.5, trust: 0.25, availability: 0.15, workload: 0.1 };
  return {
    capability: w.capability / sum,
    trust: w.trust / sum,
    availability: w.availability / sum,
    workload: w.workload / sum,
  };
}

export function StamExplorer() {
  const { apiKey, isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState<TabId>("live");

  // Benchmark controls (synthetic)
  const [trials, setTrials] = useState(50);
  const [agents, setAgents] = useState(20);
  const [roles, setRoles] = useState(4);
  const [seed, setSeed] = useState(42);
  const [bench, setBench] = useState<StamBenchmarkResult | null>(null);
  const [benchErr, setBenchErr] = useState<string | null>(null);

  // Live Assignment controls (real registry)
  const [presetId, setPresetId] = useState<PresetId>("invoice_3role");
  const [algorithm, setAlgorithm] = useState<"hungarian" | "greedy">("hungarian");
  const [showWeights, setShowWeights] = useState(false);
  const [weights, setWeights] = useState(DEFAULT_WEIGHTS);
  const [preview, setPreview] = useState<StamPreviewResponse | null>(null);
  const [liveErr, setLiveErr] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ agentId: string; roleName: string } | null>(
    null
  );
  const [candidateFilter, setCandidateFilter] = useState<"all" | "eligible" | "excluded">("all");
  const [roleFilter, setRoleFilter] = useState<string>("all");

  const benchMut = useMutation({
    mutationFn: () =>
      api.runStamBenchmark(
        {
          trials: Math.max(5, Math.min(200, trials || 50)),
          agents: Math.max(4, Math.min(60, agents || 20)),
          roles: Math.max(2, Math.min(8, roles || 4)),
          seed: Number.isFinite(seed) ? seed : 42,
        },
        apiKey
      ),
    onSuccess: (res) => {
      setBenchErr(null);
      setBench(res);
    },
    onError: (err: Error) => setBenchErr(err.message),
  });

  const previewMut = useMutation({
    mutationFn: () => {
      const preset = ROLE_PRESETS.find((p) => p.id === presetId) ?? ROLE_PRESETS[0];
      return api.runStamPreview(
        {
          task_ref: `stam-ui-${Date.now()}`,
          title: preset.title,
          roles: preset.roles,
          algorithm,
          weights,
          top_k: 25,
        },
        apiKey
      );
    },
    onSuccess: (res) => {
      setLiveErr(null);
      setPreview(res);
      setRoleFilter("all");
      const firstAssign = res.assignment.assignments[0];
      if (firstAssign) {
        setSelectedCell({ agentId: firstAssign.agent_id, roleName: firstAssign.role_name });
      } else {
        const firstCand = res.discovery.roles.find((r) => r.candidates.length > 0);
        if (firstCand) {
          setSelectedCell({
            agentId: firstCand.candidates[0].agent_id,
            roleName: firstCand.role_name,
          });
        } else {
          setSelectedCell(null);
        }
      }
    },
    onError: (err: Error) => setLiveErr(err.message),
  });

  // Build heatmap index from real discovery & assignment response
  const matrixData = useMemo(() => {
    if (!preview) return null;
    const roleNames = preview.discovery.roles.map((r) => r.role_name);
    const optimalMap = new Map<string, StamRoleAssignment>();
    for (const a of preview.assignment.assignments) {
      optimalMap.set(`${a.agent_id}::${a.role_name}`, a);
    }

    const candidateMap = new Map<
      string,
      {
        agentId: string;
        agentName: string;
        agentRole: string;
        isAvailable: boolean;
        workload: number;
        byRole: Map<string, StamCandidateMatch>;
        excludedByRole: Map<string, StamExclusionRecord>;
        isAssigned: boolean;
        maxScore: number;
      }
    >();

    for (const r of preview.discovery.roles) {
      for (const c of r.candidates) {
        let entry = candidateMap.get(c.agent_id);
        if (!entry) {
          entry = {
            agentId: c.agent_id,
            agentName: c.agent_name,
            agentRole: c.agent_role,
            isAvailable: c.is_available,
            workload: c.current_workload,
            byRole: new Map(),
            excludedByRole: new Map(),
            isAssigned: false,
            maxScore: 0,
          };
          candidateMap.set(c.agent_id, entry);
        }
        entry.byRole.set(r.role_name, c);
        if (c.score.suitability_score > entry.maxScore) {
          entry.maxScore = c.score.suitability_score;
        }
        if (optimalMap.has(`${c.agent_id}::${r.role_name}`)) {
          entry.isAssigned = true;
        }
      }
      for (const ex of r.exclusions) {
        let entry = candidateMap.get(ex.agent_id);
        if (!entry) {
          entry = {
            agentId: ex.agent_id,
            agentName: ex.agent_name,
            agentRole: "—",
            isAvailable: false,
            workload: 0,
            byRole: new Map(),
            excludedByRole: new Map(),
            isAssigned: false,
            maxScore: -1,
          };
          candidateMap.set(ex.agent_id, entry);
        }
        entry.excludedByRole.set(r.role_name, ex);
      }
    }

    const rows = Array.from(candidateMap.values()).sort((a, b) => {
      if (a.isAssigned !== b.isAssigned) return a.isAssigned ? -1 : 1;
      if (b.maxScore !== a.maxScore) return b.maxScore - a.maxScore;
      return a.agentName.localeCompare(b.agentName);
    });

    // Only show rows eligible for at least one role in the heatmap
    const heatmapRows = rows.filter((row) => row.byRole.size > 0);

    // Flat eligible & excluded records for filterable table
    const eligibleRows: Array<{
      kind: "eligible";
      roleName: string;
      agentId: string;
      agentName: string;
      agentRole: string;
      score: number;
      isOptimal: boolean;
      reason: string;
      details: string;
    }> = [];
    const excludedRows: Array<{
      kind: "excluded";
      roleName: string;
      agentId: string;
      agentName: string;
      agentRole: string;
      score: null;
      isOptimal: false;
      reason: string;
      details: string;
    }> = [];

    for (const r of preview.discovery.roles) {
      for (const c of r.candidates) {
        eligibleRows.push({
          kind: "eligible",
          roleName: r.role_name,
          agentId: c.agent_id,
          agentName: c.agent_name,
          agentRole: c.agent_role,
          score: c.score.suitability_score,
          isOptimal: optimalMap.has(`${c.agent_id}::${r.role_name}`),
          reason: optimalMap.has(`${c.agent_id}::${r.role_name}`) ? "selected_optimal" : "eligible",
          details: c.selection_reason,
        });
      }
      for (const ex of r.exclusions) {
        excludedRows.push({
          kind: "excluded",
          roleName: ex.role_name,
          agentId: ex.agent_id,
          agentName: ex.agent_name,
          agentRole: "—",
          score: null,
          isOptimal: false,
          reason: ex.reason,
          details: ex.details,
        });
      }
    }

    return { roleNames, optimalMap, heatmapRows, eligibleRows, excludedRows };
  }, [preview]);

  const selectedDetail = useMemo(() => {
    if (!preview || !selectedCell || !matrixData) return null;
    const roleResult = preview.discovery.roles.find((r) => r.role_name === selectedCell.roleName);
    const candidate =
      roleResult?.candidates.find((c) => c.agent_id === selectedCell.agentId) ?? null;
    const exclusion =
      roleResult?.exclusions.find((e) => e.agent_id === selectedCell.agentId) ?? null;
    const optimal =
      matrixData.optimalMap.get(`${selectedCell.agentId}::${selectedCell.roleName}`) ?? null;
    return { candidate, exclusion, optimal, roleName: selectedCell.roleName };
  }, [preview, selectedCell, matrixData]);

  const filteredTableRows = useMemo(() => {
    if (!matrixData) return [];
    const base =
      candidateFilter === "eligible"
        ? matrixData.eligibleRows
        : candidateFilter === "excluded"
          ? matrixData.excludedRows
          : [...matrixData.eligibleRows, ...matrixData.excludedRows];
    return roleFilter === "all" ? base : base.filter((r) => r.roleName === roleFilter);
  }, [matrixData, candidateFilter, roleFilter]);

  const activeWeights = useMemo(() => {
    if (activeTab === "live" && preview?.assignment.weights_used) {
      return preview.assignment.weights_used;
    }
    return normalizeWeights(weights);
  }, [activeTab, preview, weights]);

  const activeBackendLabel = useMemo(() => {
    if (activeTab === "benchmark" && bench) return bench.config.matcher_backend;
    if (activeTab === "live" && preview) return preview.assignment.matcher_backend;
    return null;
  }, [activeTab, bench, preview]);

  const suitabilityChartData = bench
    ? [
        {
          metric: "Mean Suitability",
          Hungarian: Number(bench.hungarian.mean_total_suitability_both_feasible.toFixed(4)),
          Greedy: Number(bench.greedy.mean_total_suitability_both_feasible.toFixed(4)),
        },
      ]
    : [];

  const feasibilityChartData = bench
    ? [
        {
          metric: "Feasibility (%)",
          Hungarian: Number((bench.hungarian.feasibility_rate * 100).toFixed(2)),
          Greedy: Number((bench.greedy.feasibility_rate * 100).toFixed(2)),
        },
      ]
    : [];

  const latencyChartData = bench
    ? [
        {
          metric: "Mean Latency",
          Hungarian: Number(bench.hungarian.mean_latency_ms.toFixed(3)),
          Greedy: Number(bench.greedy.mean_latency_ms.toFixed(3)),
        },
        {
          metric: "P95 Latency",
          Hungarian: Number(bench.hungarian.p95_latency_ms.toFixed(3)),
          Greedy: Number(bench.greedy.p95_latency_ms.toFixed(3)),
        },
      ]
    : [];

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">STAM Explorer</h1>
          <p className="text-xs text-slate-500">
            Secure Trust-Aware Agent Matching — algorithm analysis laboratory.
          </p>
        </div>
        <AuthRequiredBanner feature="live STAM discovery previews and Hungarian vs Greedy benchmarks" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Pinned Top Header */}
      <div className="shrink-0 space-y-3 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">STAM Explorer</h1>
            <p className="text-xs text-slate-500">
              Algorithm analysis laboratory for eligibility filtering, weighted suitability, and
              optimal team assignment.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Active weights readout */}
            <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600">
              <span className="font-medium text-slate-700">Weights</span>
              <span className="font-mono tabular-nums text-slate-500">
                C {Math.round((activeWeights.capability ?? 0) * 100)}% · T{" "}
                {Math.round((activeWeights.trust ?? 0) * 100)}% · A{" "}
                {Math.round((activeWeights.availability ?? 0) * 100)}% · W{" "}
                {Math.round((activeWeights.workload ?? 0) * 100)}%
              </span>
            </div>

            {activeBackendLabel && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 font-mono text-[11px] font-medium text-blue-700">
                {activeBackendLabel}
              </span>
            )}
          </div>
        </div>

        {/* Tab Bar with Explicit Data-Source Distinction */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab("live")}
              className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === "live"
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              Live Assignment
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 border border-emerald-200/70">
                Real Registry
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("benchmark")}
              className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === "benchmark"
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Benchmark
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200/70">
                Synthetic
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Tab Content */}
      <div className="min-h-0 flex-1 overflow-auto pr-0.5">
        {activeTab === "benchmark" ? (
          <div className="space-y-4 pb-4">
            {/* Compact Config Bar */}
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
                  <label className="block text-[11px] font-medium text-slate-600">
                    Trials (5–200)
                    <input
                      type="number"
                      min={5}
                      max={200}
                      value={trials}
                      onChange={(e) => setTrials(Number(e.target.value))}
                      className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                  </label>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Synthetic Agents (4–60)
                    <input
                      type="number"
                      min={4}
                      max={60}
                      value={agents}
                      onChange={(e) => setAgents(Number(e.target.value))}
                      className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                  </label>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Roles / Task (2–8)
                    <input
                      type="number"
                      min={2}
                      max={8}
                      value={roles}
                      onChange={(e) => setRoles(Number(e.target.value))}
                      className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                  </label>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Random Seed
                    <input
                      type="number"
                      value={seed}
                      onChange={(e) => setSeed(Number(e.target.value))}
                      className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                  </label>
                </div>

                <button
                  type="button"
                  disabled={benchMut.isPending}
                  onClick={() => benchMut.mutate()}
                  className="inline-flex h-[34px] items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {benchMut.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {benchMut.isPending ? "Running..." : "Run Benchmark"}
                </button>
              </div>
              <p className="mt-2.5 text-[11px] text-slate-500">
                Runs deterministic synthetic trials comparing{" "}
                <span className="font-medium text-slate-700">
                  Hungarian (`linear_sum_assignment`)
                </span>{" "}
                against a <span className="font-medium text-slate-700">Greedy</span> baseline. Does
                not touch the live agent registry or trust scores.
              </p>
            </div>

            {benchErr && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <span className="font-semibold">Benchmark failed:</span> {benchErr}
                </div>
              </div>
            )}

            {benchMut.isPending && !bench && (
              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-16 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                <p className="mt-2 text-xs font-medium text-slate-700">
                  Executing {trials} synthetic trials ({agents} agents × {roles} roles)…
                </p>
              </div>
            )}

            {!bench && !benchMut.isPending && (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white py-16 text-center">
                <FlaskConical className="h-7 w-7 text-slate-400" />
                <p className="mt-2 text-sm font-medium text-slate-800">No benchmark run yet</p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Configure trials, synthetic agents, roles, and seed above, then click{" "}
                  <strong>Run Benchmark</strong> to compare Hungarian optimality against Greedy
                  latency and feasibility.
                </p>
              </div>
            )}

            {bench && (
              <>
                {/* Unified Horizontal Metrics Strip */}
                <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">
                      Hungarian Feasibility
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {pct(bench.hungarian.feasibility_rate)}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      {bench.hungarian.feasible_trials}/{bench.config.trials} trials
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Greedy Feasibility</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {pct(bench.greedy.feasibility_rate)}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      {bench.greedy.feasible_trials}/{bench.config.trials} trials
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Both Feasible</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {bench.comparison.both_feasible_trials}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      H +{bench.comparison.hungarian_wins_feasibility} feas. wins
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Wins / Ties / Loss</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      <span className="text-blue-600">
                        {bench.comparison.hungarian_wins_score}
                      </span>
                      <span className="mx-1 text-slate-300">/</span>
                      <span className="text-slate-600">{bench.comparison.ties}</span>
                      <span className="mx-1 text-slate-300">/</span>
                      <span className="text-slate-500">{bench.comparison.greedy_wins_score}</span>
                    </div>
                    <div className="text-[10px] text-slate-500">Hungarian score W/T/L</div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Mean Advantage</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-700">
                      +{bench.comparison.mean_score_advantage_hungarian.toFixed(4)}
                    </div>
                    <div className="text-[10px] text-slate-500">suitability gain (H−G)</div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Max Advantage</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-700">
                      +{bench.comparison.max_score_advantage_hungarian.toFixed(4)}
                    </div>
                    <div className="text-[10px] text-slate-500">peak single-trial gain</div>
                  </div>
                </div>

                {/* Comparative Charts (separated by unit scale for honest visualization) */}
                <div className="grid gap-4 lg:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Mean Total Suitability
                      </h3>
                      <span className="text-[10px] text-slate-500">both-feasible trials</span>
                    </div>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={suitabilityChartData} barSize={36}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                          <XAxis dataKey="metric" stroke="#64748B" fontSize={11} />
                          <YAxis stroke="#64748B" fontSize={11} domain={[0, "auto"]} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#FFFFFF",
                              border: "1px solid #E2E8F0",
                              borderRadius: 6,
                              fontSize: 11,
                              color: "#0F172A",
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="Hungarian" fill="#2563EB" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="Greedy" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900">Feasibility Rate (%)</h3>
                      <span className="text-[10px] text-slate-500">all {bench.config.trials} trials</span>
                    </div>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={feasibilityChartData} barSize={36}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                          <XAxis dataKey="metric" stroke="#64748B" fontSize={11} />
                          <YAxis stroke="#64748B" fontSize={11} domain={[0, 100]} />
                          <Tooltip
                            formatter={(value) => [`${String(value ?? "")}%`, ""]}
                            contentStyle={{
                              backgroundColor: "#FFFFFF",
                              border: "1px solid #E2E8F0",
                              borderRadius: 6,
                              fontSize: 11,
                              color: "#0F172A",
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="Hungarian" fill="#2563EB" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="Greedy" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900">Solver Latency (ms)</h3>
                      <span className="text-[10px] text-slate-500">mean & p95</span>
                    </div>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={latencyChartData} barSize={28}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                          <XAxis dataKey="metric" stroke="#64748B" fontSize={11} />
                          <YAxis stroke="#64748B" fontSize={11} />
                          <Tooltip
                            formatter={(value) => [`${String(value ?? "")} ms`, ""]}
                            contentStyle={{
                              backgroundColor: "#FFFFFF",
                              border: "1px solid #E2E8F0",
                              borderRadius: 6,
                              fontSize: 11,
                              color: "#0F172A",
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="Hungarian" fill="#2563EB" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="Greedy" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                {/* Exact Comparison Table */}
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Benchmark Summary Table
                    </h3>
                    <span className="font-mono text-[10px] text-slate-500">
                      seed={bench.config.seed} · agents={bench.config.agents_per_trial} · roles=
                      {bench.config.roles_per_task} · backend={bench.config.matcher_backend}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                        <tr>
                          <th className="px-4 py-2">Algorithm</th>
                          <th className="px-4 py-2 text-right">Feasible Trials</th>
                          <th className="px-4 py-2 text-right">Feasibility Rate</th>
                          <th className="px-4 py-2 text-right">Mean Suitability</th>
                          <th className="px-4 py-2 text-right">Mean Latency</th>
                          <th className="px-4 py-2 text-right">P95 Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                        <tr className="bg-blue-50/30">
                          <td className="px-4 py-2.5 font-sans font-semibold text-slate-900">
                            Hungarian (Optimal)
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-700">
                            {bench.hungarian.feasible_trials} / {bench.config.trials}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-blue-700">
                            {pct(bench.hungarian.feasibility_rate)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                            {bench.hungarian.mean_total_suitability_both_feasible.toFixed(4)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-700">
                            {bench.hungarian.mean_latency_ms.toFixed(3)} ms
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-700">
                            {bench.hungarian.p95_latency_ms.toFixed(3)} ms
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-2.5 font-sans font-medium text-slate-700">
                            Greedy (Baseline)
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-600">
                            {bench.greedy.feasible_trials} / {bench.config.trials}
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-700">
                            {pct(bench.greedy.feasibility_rate)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-700">
                            {bench.greedy.mean_total_suitability_both_feasible.toFixed(4)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-600">
                            {bench.greedy.mean_latency_ms.toFixed(3)} ms
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-600">
                            {bench.greedy.p95_latency_ms.toFixed(3)} ms
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4 pb-4">
            {/* Live Assignment Toolbar */}
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block text-[11px] font-medium text-slate-600">
                    Task Role Preset
                    <select
                      value={presetId}
                      onChange={(e) => setPresetId(e.target.value as PresetId)}
                      className="mt-1 block rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    >
                      {ROLE_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-[11px] font-medium text-slate-600">
                    Solver Algorithm
                    <select
                      value={algorithm}
                      onChange={(e) => setAlgorithm(e.target.value as "hungarian" | "greedy")}
                      className="mt-1 block rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    >
                      <option value="hungarian">Hungarian (Optimal)</option>
                      <option value="greedy">Greedy (Baseline)</option>
                    </select>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowWeights((s) => !s)}
                    className={`inline-flex h-[32px] items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors cursor-pointer ${
                      showWeights
                        ? "border-blue-300 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900"
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Scoring Weights
                  </button>
                </div>

                <button
                  type="button"
                  disabled={previewMut.isPending}
                  onClick={() => previewMut.mutate()}
                  className="inline-flex h-[32px] items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {previewMut.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {previewMut.isPending ? "Evaluating..." : "Evaluate Registry"}
                </button>
              </div>

              {showWeights && (
                <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-4">
                  {(
                    [
                      ["capability", "Capability"],
                      ["trust", "Trust (Beta)"],
                      ["availability", "Availability"],
                      ["workload", "Workload"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="block text-[11px] font-medium text-slate-600">
                      <div className="flex items-center justify-between">
                        <span>{label}</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          {weights[key].toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={weights[key]}
                        onChange={(e) =>
                          setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                        }
                        className="mt-1.5 w-full accent-blue-600"
                      />
                    </label>
                  ))}
                </div>
              )}

              <p className="mt-2.5 text-[11px] text-slate-500">
                Queries the live agent registry using STAM eligibility filtering, persisted Bayesian
                trust scores, and distinct-agent assignment.
              </p>
            </div>

            {liveErr && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <span className="font-semibold">Discovery failed:</span> {liveErr}
                </div>
              </div>
            )}

            {previewMut.isPending && !preview && (
              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-16 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                <p className="mt-2 text-xs font-medium text-slate-700">
                  Scoring eligible agents and solving assignment matrix…
                </p>
              </div>
            )}

            {!preview && !previewMut.isPending && (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white py-16 text-center">
                <Database className="h-7 w-7 text-slate-400" />
                <p className="mt-2 text-sm font-medium text-slate-800">
                  No live evaluation run yet
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Select a task role preset and solver algorithm above, then click{" "}
                  <strong>Evaluate Registry</strong> to inspect the real candidate-role suitability
                  heatmap, exclusions, and optimal team assignment.
                </p>
              </div>
            )}

            {preview && matrixData && (
              <>
                {/* Infeasible Banner */}
                {!preview.assignment.feasible && (
                  <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div className="space-y-1">
                      <div className="font-semibold">Infeasible Assignment</div>
                      <p className="text-amber-800">{preview.assignment.reason}</p>
                      {preview.assignment.unfilled_roles.length > 0 && (
                        <div className="font-mono text-[11px] text-amber-800">
                          Unfilled roles: {preview.assignment.unfilled_roles.join(", ")}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Unified Live Metrics Strip */}
                <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Status</div>
                    <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                      {preview.assignment.feasible ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          <span className="text-emerald-700">Feasible</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                          <span className="text-amber-700">Infeasible</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Roles Filled</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {preview.assignment.assignments.length}/{preview.discovery.roles.length}
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Total Suitability</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {preview.assignment.total_suitability_score.toFixed(4)}
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Mean Suitability</div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {preview.assignment.mean_suitability_score.toFixed(4)}
                    </div>
                  </div>
                  <div className="px-4 py-3">
                    <div className="text-[11px] font-medium text-slate-500">Solver & Model</div>
                    <div className="mt-1 font-mono text-xs font-semibold text-blue-700">
                      {preview.assignment.algorithm}
                    </div>
                    <div
                      className="truncate font-mono text-[10px] text-slate-500"
                      title={preview.assignment.matcher_model}
                    >
                      {preview.assignment.matcher_model}
                    </div>
                  </div>
                </div>

                {/* Heatmap + Score-Breakdown Drill-Down */}
                <div className="grid gap-4 lg:grid-cols-12">
                  <div className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white lg:col-span-7">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900">
                          Candidate–Role Suitability Matrix
                        </h3>
                        <p className="text-[10px] text-slate-500">
                          Click any cell to inspect its weighted score breakdown.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm border border-emerald-500 bg-emerald-100" />
                          Optimal
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm bg-blue-200" />
                          High
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm bg-slate-100 border border-slate-200" />
                          Excluded
                        </span>
                      </div>
                    </div>

                    {matrixData.heatmapRows.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-slate-500">
                        <AlertTriangle className="mb-1.5 h-5 w-5 text-amber-500" />
                        No eligible candidates matched the required capabilities, permissions, or
                        thresholds.
                      </div>
                    ) : (
                      <div className="overflow-auto">
                        <table className="w-full border-collapse text-xs">
                          <thead className="bg-slate-50 text-[11px] font-medium text-slate-600">
                            <tr>
                              <th className="sticky left-0 z-10 border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left">
                                Candidate
                              </th>
                              {matrixData.roleNames.map((rn) => (
                                <th
                                  key={rn}
                                  className="border-b border-slate-200 px-3 py-2 text-center font-mono text-[11px]"
                                >
                                  {rn}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {matrixData.heatmapRows.map((row) => (
                              <tr key={row.agentId}>
                                <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-medium text-slate-900">
                                      {row.agentName}
                                    </span>
                                    {row.isAssigned && (
                                      <span className="rounded bg-emerald-50 px-1 py-0.5 font-mono text-[9px] font-semibold text-emerald-700 border border-emerald-200">
                                        ASSIGNED
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-400">
                                    {row.agentId}
                                  </div>
                                </td>
                                {matrixData.roleNames.map((rn) => {
                                  const match = row.byRole.get(rn);
                                  const isOptimal = matrixData.optimalMap.has(
                                    `${row.agentId}::${rn}`
                                  );
                                  const isSelected =
                                    selectedCell?.agentId === row.agentId &&
                                    selectedCell?.roleName === rn;

                                  if (!match) {
                                    const ex = row.excludedByRole.get(rn);
                                    return (
                                      <td key={rn} className="p-1.5 text-center">
                                        <button
                                          type="button"
                                          title={ex ? `${ex.reason}: ${ex.details}` : "Excluded"}
                                          onClick={() =>
                                            setSelectedCell({ agentId: row.agentId, roleName: rn })
                                          }
                                          className={`w-full rounded border px-2 py-2 font-mono text-[10px] text-slate-400 transition cursor-pointer ${
                                            isSelected
                                              ? "border-blue-600 ring-1 ring-blue-600 bg-slate-100"
                                              : "border-slate-200/70 bg-slate-50/70 hover:bg-slate-100"
                                          }`}
                                        >
                                          —
                                        </button>
                                      </td>
                                    );
                                  }

                                  return (
                                    <td key={rn} className="p-1.5 text-center">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSelectedCell({ agentId: row.agentId, roleName: rn })
                                        }
                                        style={heatCellStyle(
                                          match.score.suitability_score,
                                          isOptimal
                                        )}
                                        className={`w-full rounded border px-2 py-1.5 font-mono text-[11px] font-semibold tabular-nums transition cursor-pointer ${
                                          isSelected
                                            ? "border-blue-600 ring-2 ring-blue-600/30"
                                            : isOptimal
                                              ? "border-emerald-500"
                                              : "border-transparent hover:border-blue-400"
                                        }`}
                                      >
                                        <div>{match.score.suitability_score.toFixed(4)}</div>
                                        {isOptimal && (
                                          <div className="text-[9px] font-semibold tracking-wide text-emerald-800">
                                            ✓ OPT
                                          </div>
                                        )}
                                      </button>
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Score-Breakdown Drill-Down Inspector */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5">
                    <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Score Breakdown Drill-Down
                      </h3>
                      {selectedDetail?.optimal && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3 w-3" />
                          Selected Optimal
                        </span>
                      )}
                    </div>

                    {!selectedDetail ? (
                      <div className="py-10 text-center text-xs text-slate-400">
                        Click a cell in the suitability matrix to inspect scoring weights and
                        evidence.
                      </div>
                    ) : selectedDetail.exclusion && !selectedDetail.candidate ? (
                      <div className="space-y-3 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">
                            {selectedDetail.exclusion.agent_name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {selectedDetail.exclusion.agent_id} · role:{" "}
                            {selectedDetail.exclusion.role_name}
                          </div>
                        </div>
                        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
                          <div className="font-mono text-[11px] font-semibold">
                            Excluded: {selectedDetail.exclusion.reason}
                          </div>
                          <p className="mt-1 text-[11px] text-amber-800">
                            {selectedDetail.exclusion.details}
                          </p>
                        </div>
                      </div>
                    ) : selectedDetail.candidate ? (
                      <div className="space-y-3 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900">
                              {selectedDetail.candidate.agent_name}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500">
                              {selectedDetail.candidate.agent_id} · role:{" "}
                              <span className="text-slate-700">{selectedDetail.roleName}</span>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-mono text-base font-semibold tabular-nums text-blue-700">
                              {selectedDetail.candidate.score.suitability_score.toFixed(4)}
                            </div>
                            <div className="text-[10px] text-slate-400">suitability</div>
                          </div>
                        </div>

                        {/* Component Contribution Bars */}
                        <div className="space-y-2 rounded-md border border-slate-100 bg-slate-50/70 p-3">
                          {(
                            [
                              [
                                "Capability",
                                selectedDetail.candidate.score.capability_score,
                                selectedDetail.candidate.score.weights_used.capability ?? 0,
                                "bg-blue-600",
                              ],
                              [
                                "Trust (Beta)",
                                selectedDetail.candidate.score.trust_score,
                                selectedDetail.candidate.score.weights_used.trust ?? 0,
                                "bg-emerald-600",
                              ],
                              [
                                "Availability",
                                selectedDetail.candidate.score.availability_score,
                                selectedDetail.candidate.score.weights_used.availability ?? 0,
                                "bg-indigo-500",
                              ],
                              [
                                "Workload",
                                selectedDetail.candidate.score.workload_score,
                                selectedDetail.candidate.score.weights_used.workload ?? 0,
                                "bg-amber-500",
                              ],
                            ] as const
                          ).map(([label, raw, weight, color]) => (
                            <div key={label}>
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-medium text-slate-700">
                                  {label}{" "}
                                  <span className="font-mono text-[10px] text-slate-400">
                                    (w={weight.toFixed(2)})
                                  </span>
                                </span>
                                <span className="font-mono tabular-nums text-slate-800">
                                  {raw.toFixed(3)} →{" "}
                                  <span className="font-semibold">{(raw * weight).toFixed(4)}</span>
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-slate-200">
                                <div
                                  className={`h-full ${color}`}
                                  style={{ width: `${Math.max(0, Math.min(100, raw * 100))}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Trust Evidence Metadata */}
                        <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                          <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                            <div className="font-sans text-slate-400">Trust Source</div>
                            <div className="font-medium text-slate-800">
                              {selectedDetail.candidate.score.trust_source}
                            </div>
                          </div>
                          <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                            <div className="font-sans text-slate-400">95% Credible Interval</div>
                            <div className="font-medium text-slate-800">
                              {selectedDetail.candidate.score.trust_ci_low != null &&
                              selectedDetail.candidate.score.trust_ci_high != null
                                ? `[${selectedDetail.candidate.score.trust_ci_low.toFixed(2)}, ${selectedDetail.candidate.score.trust_ci_high.toFixed(2)}]`
                                : "—"}
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-600">
                          <span className="font-medium text-slate-700">Reason:</span>{" "}
                          {selectedDetail.candidate.selection_reason}
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {selectedDetail.candidate.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Eligible & Excluded Candidates Table */}
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
                    <div className="flex items-center gap-3">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Eligible & Excluded Candidates ({filteredTableRows.length})
                      </h3>
                      <div className="flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                        {(["all", "eligible", "excluded"] as const).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setCandidateFilter(f)}
                            className={`rounded px-2 py-0.5 capitalize transition cursor-pointer ${
                              candidateFilter === f
                                ? "bg-white font-medium text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-800"
                            }`}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    </div>

                    <select
                      value={roleFilter}
                      onChange={(e) => setRoleFilter(e.target.value)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none"
                    >
                      <option value="all">All roles</option>
                      {matrixData.roleNames.map((rn) => (
                        <option key={rn} value={rn}>
                          {rn}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="max-h-72 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                        <tr>
                          <th className="px-4 py-2">Status</th>
                          <th className="px-4 py-2">Role</th>
                          <th className="px-4 py-2">Agent</th>
                          <th className="px-4 py-2 text-right">Suitability</th>
                          <th className="px-4 py-2">Reason / Exclusion Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredTableRows.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">
                              No records match the current filter.
                            </td>
                          </tr>
                        ) : (
                          filteredTableRows.map((item, idx) => (
                            <tr
                              key={`${item.kind}-${item.roleName}-${item.agentId}-${idx}`}
                              onClick={() =>
                                setSelectedCell({ agentId: item.agentId, roleName: item.roleName })
                              }
                              className="cursor-pointer hover:bg-slate-50"
                            >
                              <td className="px-4 py-2">
                                {item.isOptimal ? (
                                  <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                                    optimal
                                  </span>
                                ) : item.kind === "eligible" ? (
                                  <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] text-blue-700">
                                    eligible
                                  </span>
                                ) : (
                                  <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                    excluded
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2 font-mono text-[11px] text-slate-700">
                                {item.roleName}
                              </td>
                              <td className="px-4 py-2">
                                <div className="font-medium text-slate-900">{item.agentName}</div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {item.agentId}
                                </div>
                              </td>
                              <td className="px-4 py-2 text-right font-mono text-[11px] tabular-nums text-slate-800">
                                {item.score !== null ? item.score.toFixed(4) : "—"}
                              </td>
                              <td className="px-4 py-2 text-[11px] text-slate-600">
                                {item.kind === "excluded" && (
                                  <span className="mr-1.5 font-mono font-medium text-amber-700">
                                    [{item.reason}]
                                  </span>
                                )}
                                {item.details}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Honest Backend Metadata Footer */}
                <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-700">Matcher note:</span>{" "}
                  {preview.assignment.matcher_note} ·{" "}
                  <span className="font-medium text-slate-700">Trust policy:</span>{" "}
                  {preview.assignment.trust_policy}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
