import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileCheck2,
  History,
  Info,
  Loader2,
  MessageSquareText,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { api, type OutcomeReceipt, type TrustHistoryEvent } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner } from "../components/ui";

type EvidenceTab = "history" | "receipts" | "feedback";

/** Exact Beta(alpha, beta) PDF via log-gamma (Lanczos approximation) — pure math from real params. */
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (zm + i);
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function buildBetaPdfSeries(alpha: number, beta: number, points = 49) {
  const logB = logGamma(alpha) + logGamma(beta) - logGamma(alpha + beta);
  const series: Array<{ x: number; density: number }> = [];
  for (let i = 0; i <= points; i++) {
    const x = i / points;
    const clamped = Math.min(0.999, Math.max(0.001, x));
    const logPdf = (alpha - 1) * Math.log(clamped) + (beta - 1) * Math.log(1 - clamped) - logB;
    series.push({
      x: Number(x.toFixed(2)),
      density: Number(Math.exp(logPdf).toFixed(3)),
    });
  }
  return series;
}

function formatOutcome(outcome: string): string {
  return outcome.replace(/_/g, " ");
}

function outcomeTone(outcome: string): "success" | "failure" | "infra" {
  if (outcome === "verified_success") return "success";
  if (outcome === "attributable_failure") return "failure";
  return "infra";
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface ChartPoint {
  idx: number;
  step: string;
  mean: number;
  outcome: string;
  alphaAfter: number;
  betaAfter: number;
  alphaBefore: number | null;
  betaBefore: number | null;
  receiptId: string | null;
  reason: string;
  createdAt: string | null;
}

function OutcomeDot(props: {
  cx?: number;
  cy?: number;
  payload?: ChartPoint;
}) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return null;
  const tone =
    payload.outcome === "prior"
      ? "prior"
      : outcomeTone(payload.outcome);
  const fill =
    tone === "success"
      ? "#059669"
      : tone === "failure"
        ? "#DC2626"
        : tone === "infra"
          ? "#D97706"
          : "#64748B";
  return (
    <circle
      cx={cx}
      cy={cy}
      r={tone === "prior" ? 3.5 : 4.5}
      fill={tone === "infra" ? "#FFFFFF" : fill}
      stroke={fill}
      strokeWidth={tone === "infra" ? 2 : 1.5}
    />
  );
}

export function TrustCenter() {
  const { apiKey, isAuthenticated } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string>(searchParams.get("agent") ?? "");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [agentQuery, setAgentQuery] = useState("");
  const [activeTab, setActiveTab] = useState<EvidenceTab>("history");
  const [evidenceSearch, setEvidenceSearch] = useState("");
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: api.listAgents,
  });

  useEffect(() => {
    const agents = agentsQ.data ?? [];
    if (!selectedId && agents.length > 0) {
      setSelectedId(agents[0].id);
    }
  }, [agentsQ.data, selectedId]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    if (pickerOpen) document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [pickerOpen]);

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

  const selectedAgent = useMemo(
    () => (agentsQ.data ?? []).find((a) => a.id === selectedId) ?? null,
    [agentsQ.data, selectedId]
  );

  const filteredAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    const list = agentsQ.data ?? [];
    if (!q) return list;
    return list.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.owner.toLowerCase().includes(q)
    );
  }, [agentsQ.data, agentQuery]);

  const trust = trustQ.data;
  const history = historyQ.data ?? [];
  const receipts = evidenceQ.data ?? [];
  const feedback = feedbackQ.data ?? [];

  const chartData: ChartPoint[] = useMemo(() => {
    const priorAlpha = history[0]?.alpha_before ?? trust?.alpha ?? 2;
    const priorBeta = history[0]?.beta_before ?? trust?.beta ?? 2;
    const priorPoint: ChartPoint = {
      idx: 0,
      step: "Prior",
      mean: Number((priorAlpha / (priorAlpha + priorBeta)).toFixed(4)),
      outcome: "prior",
      alphaAfter: priorAlpha,
      betaAfter: priorBeta,
      alphaBefore: null,
      betaBefore: null,
      receiptId: null,
      reason: trust?.prior_policy ?? "Beta(2, 2) uninformative prior",
      createdAt: null,
    };
    return [
      priorPoint,
      ...history.map((e: TrustHistoryEvent, i: number) => ({
        idx: i + 1,
        step: `#${i + 1}`,
        mean: Number(e.posterior_mean_after.toFixed(4)),
        outcome: e.outcome,
        alphaAfter: e.alpha_after,
        betaAfter: e.beta_after,
        alphaBefore: e.alpha_before,
        betaBefore: e.beta_before,
        receiptId: e.receipt_id,
        reason: e.reason,
        createdAt: e.created_at,
      })),
    ];
  }, [history, trust]);

  const priorPdfData = useMemo(() => {
    if (!trust) return [];
    return buildBetaPdfSeries(trust.alpha, trust.beta);
  }, [trust]);

  const filteredHistory = useMemo(() => {
    const q = evidenceSearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        h.outcome.toLowerCase().includes(q) ||
        h.receipt_id.toLowerCase().includes(q) ||
        h.workflow_id.toLowerCase().includes(q) ||
        h.reason.toLowerCase().includes(q)
    );
  }, [history, evidenceSearch]);

  const filteredReceipts = useMemo(() => {
    const q = evidenceSearch.trim().toLowerCase();
    if (!q) return receipts;
    return receipts.filter(
      (r) =>
        r.id.toLowerCase().includes(q) ||
        r.verification_status.toLowerCase().includes(q) ||
        r.verdict_summary.toLowerCase().includes(q) ||
        r.result_hash.toLowerCase().includes(q) ||
        r.workflow_id.toLowerCase().includes(q)
    );
  }, [receipts, evidenceSearch]);

  const filteredFeedback = useMemo(() => {
    const q = evidenceSearch.trim().toLowerCase();
    if (!q) return feedback;
    return feedback.filter(
      (f) =>
        f.comment.toLowerCase().includes(q) ||
        f.reviewer_agent_id.toLowerCase().includes(q) ||
        f.receipt_id.toLowerCase().includes(q)
    );
  }, [feedback, evidenceSearch]);

  const selectedReceipt: OutcomeReceipt | null = useMemo(
    () => receipts.find((r) => r.id === selectedReceiptId) ?? null,
    [receipts, selectedReceiptId]
  );

  function selectAgent(id: string) {
    setSelectedId(id);
    setPickerOpen(false);
    setAgentQuery("");
    setSelectedReceiptId(null);
    setSearchParams({ agent: id }, { replace: true });
  }

  function copyHash(hash: string) {
    void navigator.clipboard.writeText(hash);
    setCopiedHash(hash);
    window.setTimeout(() => setCopiedHash(null), 1600);
  }

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">Trust Center</h1>
          <p className="text-xs text-slate-500">
            Beta-Bayesian reputation analytics, 90% credible intervals, and cryptographic outcome
            receipts.
          </p>
        </div>
        <AuthRequiredBanner feature="Beta-Bayesian reputation scores, credible intervals, receipts, and history" />
      </div>
    );
  }

  const isLoading = trustQ.isLoading || historyQ.isLoading;
  const loadError = trustQ.error ?? historyQ.error;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Pinned Header with Searchable Agent Selector */}
      <div className="shrink-0 space-y-3 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">Trust Center</h1>
            <p className="text-xs text-slate-500">
              Beta(2, 2) Bayesian reputation, SciPy 90% credible intervals, SHA-256 outcome
              receipts, and audit-only peer notes.
            </p>
          </div>

          {/* Searchable Agent Selector */}
          <div ref={pickerRef} className="relative w-full sm:w-80">
            <button
              type="button"
              onClick={() => setPickerOpen((o) => !o)}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-left text-xs shadow-xs transition hover:border-blue-400 focus:border-blue-500 focus:outline-none cursor-pointer"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-900">
                  {selectedAgent ? selectedAgent.name : "Select an agent"}
                </div>
                {selectedAgent && (
                  <div className="truncate text-[10px] text-slate-500">
                    {selectedAgent.role} · owner: {selectedAgent.owner}
                  </div>
                )}
              </div>
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            </button>

            {pickerOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                <div className="flex items-center gap-2 border-b border-slate-100 px-2.5 py-2">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input
                    autoFocus
                    type="text"
                    value={agentQuery}
                    onChange={(e) => setAgentQuery(e.target.value)}
                    placeholder="Search agent name, role, owner, or ID…"
                    className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
                <div className="max-h-60 overflow-auto py-1">
                  {filteredAgents.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-slate-400">
                      No matching agents
                    </div>
                  ) : (
                    filteredAgents.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => selectAgent(a.id)}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition cursor-pointer ${
                          a.id === selectedId ? "bg-blue-50 text-blue-900" : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-900">{a.name}</div>
                          <div className="truncate text-[10px] text-slate-500">
                            {a.role} · {a.owner}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {a.id.slice(0, 10)}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Unified Agent Reputation Summary Strip */}
        {trust && (
          <div className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white md:grid-cols-12 md:divide-x md:divide-y-0">
            {/* Posterior Mean + Beta params */}
            <div className="px-4 py-3 md:col-span-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500">Posterior Mean</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    trust.is_cold_start
                      ? "border border-slate-200 bg-slate-100 text-slate-600"
                      : "border border-blue-200 bg-blue-50 text-blue-700"
                  }`}
                >
                  {trust.is_cold_start ? "Cold start" : "Persisted"}
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {trust.posterior_mean.toFixed(3)}
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  Beta({trust.alpha}, {trust.beta})
                </span>
              </div>
            </div>

            {/* Visual 90% Credible Interval */}
            <div className="px-4 py-3 md:col-span-4">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-500">90% Credible Interval</span>
                <span className="font-mono font-semibold tabular-nums text-slate-800">
                  [{trust.ci_low.toFixed(2)}, {trust.ci_high.toFixed(2)}]
                </span>
              </div>
              <div className="relative mt-3 h-2 w-full rounded-full bg-slate-100">
                <div
                  className="absolute top-0 h-2 rounded-full bg-blue-200 border border-blue-400/70"
                  style={{
                    left: `${trust.ci_low * 100}%`,
                    width: `${Math.max(2, (trust.ci_high - trust.ci_low) * 100)}%`,
                  }}
                />
                <div
                  className="absolute -top-1 h-4 w-0.5 rounded bg-blue-700"
                  style={{ left: `${trust.posterior_mean * 100}%` }}
                  title={`Mean: ${trust.posterior_mean.toFixed(3)}`}
                />
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[9px] text-slate-400">
                <span>0.0</span>
                <span>0.5 prior</span>
                <span>1.0</span>
              </div>
            </div>

            {/* Confidence */}
            <div className="px-4 py-3 md:col-span-2">
              <div className="text-[11px] font-medium text-slate-500">Confidence</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900">
                {(trust.confidence * 100).toFixed(1)}%
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-blue-600"
                  style={{ width: `${Math.max(0, Math.min(100, trust.confidence * 100))}%` }}
                />
              </div>
            </div>

            {/* Outcomes Breakdown (Attributable vs Unpenalized Infra) */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 md:col-span-3">
              <div>
                <div className="text-[11px] font-medium text-slate-500">Verified</div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-700">
                  {trust.verified_successes}
                </div>
                <div className="text-[10px] text-slate-400">+1 α</div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500">Bad Work</div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-red-600">
                  {trust.attributable_failures}
                </div>
                <div className="text-[10px] text-slate-400">+1 β (penalized)</div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-slate-500">Infra</div>
                <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-600">
                  {trust.infra_failures}
                </div>
                <div className="text-[10px] text-slate-400">unpenalized</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Main Content */}
      <div className="min-h-0 flex-1 space-y-4 overflow-auto pr-0.5 pb-4">
        {loadError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Failed to load trust data: {(loadError as Error).message}</span>
          </div>
        )}

        {isLoading && (
          <div className="flex items-center justify-center rounded-lg border border-slate-200 bg-white py-16 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-600" />
            Loading Bayesian reputation profile…
          </div>
        )}

        {/* Progression Chart OR Cold-Start Prior Distribution */}
        {!isLoading && trust && (
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            {history.length === 0 ? (
              <div className="grid gap-4 lg:grid-cols-12 lg:items-center">
                <div className="lg:col-span-7">
                  <div className="mb-2 flex items-center justify-between">
                    <h2 className="text-xs font-semibold text-slate-900">
                      Cold-Start Prior Distribution · Beta({trust.alpha}, {trust.beta})
                    </h2>
                    <span className="font-mono text-[10px] text-slate-500">
                      90% CI [{trust.ci_low.toFixed(2)}, {trust.ci_high.toFixed(2)}]
                    </span>
                  </div>
                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={priorPdfData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis
                          dataKey="x"
                          stroke="#64748B"
                          fontSize={10}
                          tickFormatter={(v) => Number(v).toFixed(1)}
                        />
                        <YAxis stroke="#64748B" fontSize={10} hide />
                        <Tooltip
                          formatter={(v) => [Number(v ?? 0).toFixed(3), "Density"]}
                          labelFormatter={(l) => `Trust θ = ${Number(l).toFixed(2)}`}
                          contentStyle={{
                            backgroundColor: "#FFFFFF",
                            border: "1px solid #E2E8F0",
                            borderRadius: 6,
                            fontSize: 11,
                          }}
                        />
                        <ReferenceArea
                          x1={Number(trust.ci_low.toFixed(2))}
                          x2={Number(trust.ci_high.toFixed(2))}
                          fill="#DBEAFE"
                          fillOpacity={0.6}
                        />
                        <ReferenceLine
                          x={Number(trust.posterior_mean.toFixed(2))}
                          stroke="#2563EB"
                          strokeDasharray="3 3"
                        />
                        <Area
                          type="monotone"
                          dataKey="density"
                          stroke="#2563EB"
                          fill="#93C5FD"
                          fillOpacity={0.25}
                          strokeWidth={2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4 text-xs lg:col-span-5">
                  <div className="flex items-center gap-2 font-semibold text-slate-800">
                    <Info className="h-4 w-4 text-blue-600" />
                    No verified outcome history yet
                  </div>
                  <p className="mt-1.5 leading-relaxed text-slate-600">
                    This agent is at its cold-start prior (<strong>{trust.prior_policy}</strong>).
                    Its posterior mean is <strong>{trust.posterior_mean.toFixed(3)}</strong> with a
                    wide 90% credible interval. Run signed workflows to issue verified receipts and
                    build persisted evidence.
                  </p>
                  <p className="mt-2 font-mono text-[10px] text-slate-500">
                    Source: {trust.trust_source}
                  </p>
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-semibold text-slate-900">
                      Posterior Trust Progression ({history.length} outcome
                      {history.length === 1 ? "" : "s"})
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Step-by-step posterior mean from real Beta-Bayesian updates. Shaded band marks
                      the current 90% SciPy credible interval.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                      Verified success
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
                      Attributable failure
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2.5 w-2.5 rounded-full border-2 border-amber-600 bg-white" />
                      Infra (unpenalized)
                    </span>
                  </div>
                </div>

                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="step" stroke="#64748B" fontSize={10} />
                      <YAxis domain={[0, 1]} stroke="#64748B" fontSize={10} />
                      <ReferenceArea
                        y1={trust.ci_low}
                        y2={trust.ci_high}
                        fill="#DBEAFE"
                        fillOpacity={0.35}
                      />
                      <ReferenceLine y={0.5} stroke="#94A3B8" strokeDasharray="4 4" />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const pt = payload[0].payload as ChartPoint;
                          return (
                            <div className="rounded-md border border-slate-200 bg-white p-2.5 text-[11px] shadow-md">
                              <div className="font-semibold text-slate-900">
                                {pt.step} · {formatOutcome(pt.outcome)}
                              </div>
                              <div className="mt-1 font-mono text-slate-700">
                                mean: <strong>{pt.mean.toFixed(4)}</strong>
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {pt.alphaBefore != null
                                  ? `Beta(${pt.alphaBefore},${pt.betaBefore}) → Beta(${pt.alphaAfter},${pt.betaAfter})`
                                  : `Beta(${pt.alphaAfter},${pt.betaAfter})`}
                              </div>
                              {pt.receiptId && (
                                <div className="mt-1 font-mono text-[10px] text-slate-400">
                                  receipt: {pt.receiptId}
                                </div>
                              )}
                              <div className="mt-1 max-w-xs text-[10px] text-slate-500">
                                {pt.reason}
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="mean"
                        stroke="#2563EB"
                        strokeWidth={2}
                        dot={<OutcomeDot />}
                        activeDot={{ r: 6, stroke: "#1D4ED8", strokeWidth: 2, fill: "#FFFFFF" }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tabbed Evidence Workspace */}
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab("history")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === "history"
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <History className="h-3.5 w-3.5" />
                History ({history.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("receipts")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === "receipts"
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                Verified Receipts ({receipts.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("feedback")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                  activeTab === "feedback"
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                Peer Feedback ({feedback.length})
                <span className="rounded border border-slate-200 bg-slate-100 px-1 py-0.5 text-[9px] font-medium text-slate-500">
                  Audit only
                </span>
              </button>
            </div>

            <div className="relative my-1.5 w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={evidenceSearch}
                onChange={(e) => setEvidenceSearch(e.target.value)}
                placeholder={`Filter ${activeTab}…`}
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {activeTab === "history" && (
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-2">Outcome</th>
                    <th className="px-4 py-2">Beta Transition</th>
                    <th className="px-4 py-2 text-right">Mean After</th>
                    <th className="px-4 py-2">Receipt / Workflow</th>
                    <th className="px-4 py-2">Reason</th>
                    <th className="px-4 py-2 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-400">
                        No trust update events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((h) => {
                      const tone = outcomeTone(h.outcome);
                      return (
                        <tr key={h.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                tone === "success"
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : tone === "failure"
                                    ? "border-red-200 bg-red-50 text-red-700"
                                    : "border-amber-200 bg-amber-50 text-amber-800"
                              }`}
                            >
                              {tone === "success" ? (
                                <CheckCircle2 className="h-3 w-3" />
                              ) : tone === "failure" ? (
                                <ShieldAlert className="h-3 w-3" />
                              ) : (
                                <AlertCircle className="h-3 w-3" />
                              )}
                              {tone === "infra" ? "infra (unpenalized)" : formatOutcome(h.outcome)}
                            </span>
                          </td>
                          <td className="px-4 py-2 font-mono text-[11px] text-slate-600 tabular-nums">
                            ({h.alpha_before},{h.beta_before}) → ({h.alpha_after},{h.beta_after})
                          </td>
                          <td className="px-4 py-2 text-right font-mono text-[11px] font-semibold text-slate-900 tabular-nums">
                            {h.posterior_mean_after.toFixed(4)}
                          </td>
                          <td className="px-4 py-2 font-mono text-[10px] text-slate-500">
                            <div>{h.receipt_id}</div>
                            <div className="text-slate-400">{h.workflow_id}</div>
                          </td>
                          <td className="max-w-xs truncate px-4 py-2 text-[11px] text-slate-600">
                            {h.reason}
                          </td>
                          <td className="px-4 py-2 text-right text-[10px] text-slate-400 whitespace-nowrap">
                            {formatTimestamp(h.created_at)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === "receipts" && (
            <div className="grid divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
              <div className="max-h-80 overflow-auto lg:col-span-7">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                    <tr>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2">Receipt ID</th>
                      <th className="px-4 py-2">Summary</th>
                      <th className="px-4 py-2 text-right">Attempt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredReceipts.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-10 text-center text-xs text-slate-400">
                          No outcome receipts issued for this agent yet.
                        </td>
                      </tr>
                    ) : (
                      filteredReceipts.map((r) => {
                        const tone = outcomeTone(r.verification_status);
                        const isSel = r.id === selectedReceiptId;
                        return (
                          <tr
                            key={r.id}
                            onClick={() => setSelectedReceiptId(r.id)}
                            className={`cursor-pointer transition ${
                              isSel ? "bg-blue-50/70" : "hover:bg-slate-50"
                            }`}
                          >
                            <td className="px-4 py-2">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                  tone === "success"
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : tone === "failure"
                                      ? "border-red-200 bg-red-50 text-red-700"
                                      : "border-amber-200 bg-amber-50 text-amber-800"
                                }`}
                              >
                                {tone === "infra"
                                  ? "infra (unpenalized)"
                                  : formatOutcome(r.verification_status)}
                              </span>
                            </td>
                            <td className="px-4 py-2 font-mono text-[11px] text-slate-800">
                              {r.id}
                            </td>
                            <td className="max-w-xs truncate px-4 py-2 text-[11px] text-slate-600">
                              {r.verdict_summary}
                            </td>
                            <td className="px-4 py-2 text-right font-mono text-[11px] text-slate-500">
                              #{r.attempt}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="max-h-80 overflow-auto bg-slate-50/50 p-4 text-xs lg:col-span-5">
                {!selectedReceipt ? (
                  <div className="flex h-full min-h-[120px] flex-col items-center justify-center text-center text-slate-400">
                    <ShieldCheck className="mb-1.5 h-5 w-5 text-slate-300" />
                    Select a receipt row to inspect its SHA-256 hash and verification checks.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {selectedReceipt.id}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {formatTimestamp(selectedReceipt.issued_at)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">{selectedReceipt.verdict_summary}</p>

                    <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                      <div className="flex items-center justify-between text-[10px] text-slate-400">
                        <span>Result SHA-256</span>
                        <button
                          type="button"
                          onClick={() => copyHash(selectedReceipt.result_hash)}
                          className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 cursor-pointer"
                        >
                          {copiedHash === selectedReceipt.result_hash ? (
                            <>
                              <Check className="h-3 w-3" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" /> Copy
                            </>
                          )}
                        </button>
                      </div>
                      <div className="mt-1 break-all font-mono text-[10px] text-slate-700">
                        {selectedReceipt.result_hash}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 font-mono text-[10px]">
                      <div className="rounded border border-slate-200 bg-white px-2 py-1.5">
                        <span className="font-sans text-slate-400">Workflow</span>
                        <div className="truncate text-slate-700">{selectedReceipt.workflow_id}</div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2 py-1.5">
                        <span className="font-sans text-slate-400">Task</span>
                        <div className="truncate text-slate-700">{selectedReceipt.task_id}</div>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 text-[10px] font-medium text-slate-500">
                        Verification Checks
                      </div>
                      <pre className="max-h-32 overflow-auto rounded border border-slate-200 bg-white p-2 font-mono text-[10px] text-slate-700">
                        {JSON.stringify(selectedReceipt.checks, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "feedback" && (
            <div className="space-y-0">
              <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] text-slate-600">
                Receipt-gated peer reviews are recorded for <strong>audit visibility only</strong>{" "}
                and never directly modify Beta-Bayesian trust parameters.
              </div>
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                    <tr>
                      <th className="px-4 py-2">Rating</th>
                      <th className="px-4 py-2">Comment</th>
                      <th className="px-4 py-2">Reviewer</th>
                      <th className="px-4 py-2">Receipt</th>
                      <th className="px-4 py-2 text-right">Trust Effect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredFeedback.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-10 text-center text-xs text-slate-400">
                          No peer feedback recorded for this agent.
                        </td>
                      </tr>
                    ) : (
                      filteredFeedback.map((f) => (
                        <tr key={f.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2 font-mono font-semibold text-slate-900">
                            {f.rating}/5
                          </td>
                          <td className="max-w-sm px-4 py-2 text-[11px] text-slate-700">
                            {f.comment || "—"}
                          </td>
                          <td className="px-4 py-2 font-mono text-[10px] text-slate-500">
                            {f.reviewer_agent_id}
                          </td>
                          <td className="px-4 py-2 font-mono text-[10px] text-slate-500">
                            {f.receipt_id}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                              {f.affects_trust_directly ? "Direct" : "None (audit only)"}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
