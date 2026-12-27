import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserX,
  X,
  XCircle,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type AttackRun } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner } from "../components/ui";

type AttackType = "impersonation" | "fake_reviews" | "bad_work";

interface AttackMeta {
  type: AttackType;
  label: string;
  shortDesc: string;
  icon: typeof KeyRound;
}

const ATTACK_CATALOG: AttackMeta[] = [
  {
    type: "impersonation",
    label: "Impersonation",
    shortDesc: "Forged signature / unauthorized sender",
    icon: KeyRound,
  },
  {
    type: "fake_reviews",
    label: "Fake Reviews",
    shortDesc: "Multi-account Sybil / self-review burst",
    icon: UserX,
  },
  {
    type: "bad_work",
    label: "Bad Work",
    shortDesc: "Corrupted signed result & STAM recovery",
    icon: AlertTriangle,
  },
];

function labelForType(type: string): string {
  if (type === "impersonation") return "Impersonation";
  if (type === "fake_reviews") return "Fake Reviews";
  if (type === "bad_work") return "Bad Work";
  return type.replace(/_/g, " ");
}

function formatTime(iso: string): string {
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

function trustDelta(run: AttackRun): number | null {
  if (run.trust_before.mean == null || run.trust_after.mean == null) return null;
  return run.trust_after.mean - run.trust_before.mean;
}

function extractStatusCodes(obj: unknown): string[] {
  const found = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (
        (k.toLowerCase().includes("status_code") || k.toLowerCase() === "http_status") &&
        typeof v === "number"
      ) {
        found.add(`HTTP ${v}`);
      } else if (v && typeof v === "object") {
        walk(v);
      }
    }
  };
  walk(obj);
  return Array.from(found);
}

interface HealingStep {
  id: string;
  label: string;
  detail: string;
  tone: "ok" | "warn" | "crit" | "info";
  observed: boolean;
}

function buildHealingFlow(run: AttackRun): HealingStep[] {
  const eventsLower = run.audit_event_types.map((e) => e.toLowerCase());
  const respText = JSON.stringify(run.actual_response ?? {}).toLowerCase();
  const delta = trustDelta(run);

  const detected =
    eventsLower.some(
      (e) =>
        e.includes("fail") ||
        e.includes("invalid") ||
        e.includes("reject") ||
        e.includes("attack") ||
        e.includes("verify")
    ) ||
    respText.includes("attributable_failure") ||
    respText.includes("failed");

  const penalized = delta !== null && delta < -0.0001;
  const reassigned =
    eventsLower.some((e) => e.includes("reassign") || e.includes("recover")) ||
    respText.includes("reassign") ||
    respText.includes("replacement");
  const recovered =
    respText.includes('"recovered"') ||
    respText.includes("recovery_completed") ||
    respText.includes("completed") && reassigned;

  return [
    {
      id: "detect",
      label: "Detection",
      detail: detected ? "Verifier flagged invalid output" : "No failure signal recorded",
      tone: detected ? "warn" : "info",
      observed: detected,
    },
    {
      id: "penalty",
      label: "Beta Penalty",
      detail: penalized
        ? `Mean ${run.trust_before.mean?.toFixed(3)} → ${run.trust_after.mean?.toFixed(3)}`
        : "Trust unchanged",
      tone: penalized ? "crit" : "info",
      observed: penalized,
    },
    {
      id: "reassign",
      label: "STAM Reassignment",
      detail: reassigned ? "Failed agent excluded; alternate picked" : "Not triggered in response",
      tone: reassigned ? "info" : "warn",
      observed: reassigned,
    },
    {
      id: "recover",
      label: "Verified Recovery",
      detail: recovered ? "Dependent task completed & verified" : "No recovery completion flag",
      tone: recovered ? "ok" : "warn",
      observed: recovered,
    },
  ];
}

export function AttackLaboratory() {
  const { apiKey, isAuthenticated } = useAuth();
  const qc = useQueryClient();
  const [selectedAttack, setSelectedAttack] = useState<AttackType>("bad_work");
  const [runningType, setRunningType] = useState<AttackType | "all" | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);

  const historyQ = useQuery({
    queryKey: ["attacks", apiKey],
    queryFn: () => api.listAttacks(apiKey),
    enabled: isAuthenticated,
  });

  const runs: AttackRun[] = historyQ.data ?? [];

  useEffect(() => {
    if (!selectedRunId && runs.length > 0) {
      setSelectedRunId(runs[0].id);
    }
  }, [runs, selectedRunId]);

  const runMut = useMutation({
    mutationFn: (type: AttackType | "all") => {
      setRunningType(type);
      return api.runAttack(type, apiKey);
    },
    onSuccess: (res) => {
      setRunningType(null);
      if ("runs" in res) {
        setNotice({
          tone: res.passed === res.total ? "ok" : "err",
          text: `Executed ${res.total} isolated attack harnesses — ${res.passed}/${res.total} defenses passed.`,
        });
        if (res.runs[0]) setSelectedRunId(res.runs[0].id);
      } else {
        setNotice({
          tone: res.passed ? "ok" : "err",
          text: `Executed '${labelForType(res.attack_type)}' — defense ${res.passed ? "PASSED" : "FAILED"}.`,
        });
        setSelectedRunId(res.id);
      }
      void qc.invalidateQueries({ queryKey: ["attacks", apiKey] });
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => {
      setRunningType(null);
      setNotice({ tone: "err", text: `Execution failed: ${err.message}` });
    },
  });

  const activeRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  );

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((r) => {
      if (typeFilter !== "all" && r.attack_type !== typeFilter) return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.attack_type.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.attempted_action.toLowerCase().includes(q) ||
        r.audit_event_types.some((e) => e.toLowerCase().includes(q))
      );
    });
  }, [runs, searchQuery, typeFilter]);

  const chartData = useMemo(() => {
    return runs
      .slice(0, 8)
      .reverse()
      .map((r) => {
        const before = r.trust_before.mean ?? 0;
        const after = r.trust_after.mean ?? 0;
        return {
          id: r.id,
          name: `${labelForType(r.attack_type).split(" ")[0]} · ${r.id.slice(-4)}`,
          Before: Number(before.toFixed(3)),
          After: Number(after.toFixed(3)),
          isNegative: after < before - 0.0001,
        };
      });
  }, [runs]);

  const activeStatusCodes = useMemo(
    () => (activeRun ? extractStatusCodes(activeRun.actual_response) : []),
    [activeRun]
  );

  const healingSteps = useMemo(
    () => (activeRun && activeRun.attack_type === "bad_work" ? buildHealingFlow(activeRun) : []),
    [activeRun]
  );

  function copyPayload(run: AttackRun) {
    void navigator.clipboard.writeText(JSON.stringify(run.actual_response, null, 2));
    setCopiedId(run.id);
    window.setTimeout(() => setCopiedId(null), 1600);
  }

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">Attack Laboratory</h1>
          <p className="text-xs text-slate-500">
            Interactive security testing console exercising real Ed25519, anti-Sybil, independent
            verifier, and STAM self-healing controls.
          </p>
        </div>
        <AuthRequiredBanner feature="executing live attack harnesses and viewing persisted defense reports" />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Pinned Header & Compact Attack Selector */}
      <div className="shrink-0 space-y-3 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                Attack Laboratory
              </h1>
              <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                Isolated from Registry
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Executes reproducible synthetic attacks against live APIs. Temporary{" "}
              <code className="font-mono text-[11px] text-slate-600">lab-*</code> accounts remain
              hidden from the default Agent Registry.
            </p>
          </div>

          <button
            type="button"
            disabled={runMut.isPending}
            onClick={() => runMut.mutate("all")}
            className="inline-flex h-[34px] items-center gap-1.5 rounded-md bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {runningType === "all" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5" />
            )}
            {runningType === "all" ? "Running Suite…" : "Run All 3 Attacks"}
          </button>
        </div>

        {/* Compact Attack Selector Strip */}
        <div className="grid gap-2 sm:grid-cols-3">
          {ATTACK_CATALOG.map((item) => {
            const Icon = item.icon;
            const isSelected = selectedAttack === item.type;
            const isRunningThis = runningType === item.type;
            return (
              <div
                key={item.type}
                onClick={() => setSelectedAttack(item.type)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition cursor-pointer ${
                  isSelected
                    ? "border-blue-400 bg-blue-50/50"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${
                      isSelected
                        ? "border-blue-200 bg-blue-100 text-blue-700"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-900">
                      {item.label}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">{item.shortDesc}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={runMut.isPending}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedAttack(item.type);
                    runMut.mutate(item.type);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-blue-400 hover:text-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {isRunningThis ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  Run
                </button>
              </div>
            );
          })}
        </div>

        {notice && (
          <div
            className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
              notice.tone === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : notice.tone === "err"
                  ? "border-red-200 bg-red-50 text-red-700"
                  : "border-blue-200 bg-blue-50 text-blue-800"
            }`}
          >
            <span className="font-mono text-[11px]">{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-current opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Split Workspace */}
      <div className="grid min-h-0 flex-1 gap-4 overflow-hidden lg:grid-cols-12">
        {/* Left: Searchable Attack History Table */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white lg:col-span-5">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
            <h2 className="text-xs font-semibold text-slate-900">
              Attack History ({filteredRuns.length})
            </h2>
            <div className="flex items-center gap-1.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search…"
                  className="w-28 rounded border border-slate-200 bg-slate-50 py-1 pl-6 pr-2 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none sm:w-36"
                />
              </div>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-[11px] text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none"
              >
                <option value="all">All</option>
                <option value="impersonation">Impersonation</option>
                <option value="fake_reviews">Fake Reviews</option>
                <option value="bad_work">Bad Work</option>
              </select>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto divide-y divide-slate-100">
            {historyQ.isLoading ? (
              <div className="flex items-center justify-center py-12 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-600" />
                Loading persisted attack reports…
              </div>
            ) : filteredRuns.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-12 text-center text-xs text-slate-400">
                <ShieldCheck className="mb-1.5 h-6 w-6 text-slate-300" />
                No attack reports match the current view. Run an attack above to generate real
                evidence.
              </div>
            ) : (
              filteredRuns.map((r) => {
                const isSel = activeRun?.id === r.id;
                const delta = trustDelta(r);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRunId(r.id)}
                    className={`flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left transition cursor-pointer ${
                      isSel ? "bg-blue-50/70" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900">
                          {labelForType(r.attack_type)}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {r.id.slice(-6)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">{r.summary}</p>
                      <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-slate-400">
                        <span>{formatTime(r.created_at)}</span>
                        {delta !== null && (
                          <span
                            className={
                              delta < -0.0001 ? "font-semibold text-red-600" : "text-slate-500"
                            }
                          >
                            Δ {delta >= 0 ? "+" : ""}
                            {delta.toFixed(3)}
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        r.passed
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-red-200 bg-red-50 text-red-700"
                      }`}
                    >
                      {r.passed ? "PASS" : "FAIL"}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Execution Timeline, Self-Healing Flow & Before/After Chart */}
        <div className="min-h-0 space-y-4 overflow-auto pr-0.5 lg:col-span-7">
          {!activeRun ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 text-center">
              <ShieldAlert className="h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-800">No attack selected</p>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Execute Impersonation, Fake Reviews, or Bad Work above—or select a persisted report
                from the history list—to inspect its timeline and reputation impact.
              </p>
            </div>
          ) : (
            <>
              {/* Execution Timeline Card */}
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">
                        {labelForType(activeRun.attack_type)}
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          activeRun.passed
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-red-200 bg-red-50 text-red-700"
                        }`}
                      >
                        {activeRun.passed ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <XCircle className="h-3 w-3" />
                        )}
                        {activeRun.passed ? "DEFENSE PASSED" : "DEFENSE FAILED"}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      {activeRun.id} · {formatTime(activeRun.created_at)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-blue-400 hover:bg-white hover:text-blue-700 cursor-pointer"
                  >
                    Open Evidence Drawer
                  </button>
                </div>

                {/* Clear 4-Step Execution Timeline */}
                <ol className="mt-3 space-y-2.5 border-l-2 border-slate-200 pl-4 text-xs">
                  <li className="relative">
                    <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-slate-500" />
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      1 · Attack Objective
                    </div>
                    <div className="mt-0.5 text-slate-800">{activeRun.attempted_action}</div>
                  </li>
                  <li className="relative">
                    <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-600" />
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      2 · Target & Victim
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-700">
                      <span>affected: {activeRun.affected_agent_id ?? "none"}</span>
                      <span>victim: {activeRun.victim_agent_id ?? "none"}</span>
                    </div>
                  </li>
                  <li className="relative">
                    <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-indigo-500" />
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      3 · Genuine Defense Response
                    </div>
                    <div className="mt-0.5 text-slate-700">{activeRun.expected_defense}</div>
                    {activeStatusCodes.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {activeStatusCodes.map((code) => (
                          <span
                            key={code}
                            className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700"
                          >
                            {code}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                  <li className="relative">
                    <span
                      className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white ${
                        activeRun.passed ? "bg-emerald-600" : "bg-red-600"
                      }`}
                    />
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      4 · Verdict & Reputation Impact
                    </div>
                    <div className="mt-0.5 text-slate-800">{activeRun.summary}</div>
                    <div className="mt-1 font-mono text-[11px] text-slate-600">
                      Trust:{" "}
                      <strong>{activeRun.trust_before.mean?.toFixed(3) ?? "—"}</strong> →{" "}
                      <strong
                        className={
                          (trustDelta(activeRun) ?? 0) < -0.0001
                            ? "text-red-600"
                            : "text-emerald-700"
                        }
                      >
                        {activeRun.trust_after.mean?.toFixed(3) ?? "—"}
                      </strong>
                      {(trustDelta(activeRun) ?? 0) === 0 && (
                        <span className="ml-2 font-sans text-[10px] text-slate-500">
                          (unchanged — victim/network protected)
                        </span>
                      )}
                    </div>
                  </li>
                </ol>
              </div>

              {/* Event-Driven Self-Healing Flow (only for bad_work runs) */}
              {activeRun.attack_type === "bad_work" && (
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
                      <h3 className="text-xs font-semibold text-slate-900">
                        Observed Self-Healing Flow
                      </h3>
                    </div>
                    <span className="text-[10px] text-slate-400">
                      Derived strictly from real audit & response events
                    </span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-4">
                    {healingSteps.map((step, idx) => (
                      <div key={step.id} className="relative flex items-stretch gap-1.5">
                        <div
                          className={`flex-1 rounded-md border p-2.5 text-[11px] transition ${
                            !step.observed
                              ? "border-dashed border-slate-200 bg-slate-50 text-slate-400"
                              : step.tone === "crit"
                                ? "border-red-200 bg-red-50/70 text-red-900"
                                : step.tone === "ok"
                                  ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                                  : step.tone === "warn"
                                    ? "border-amber-200 bg-amber-50/70 text-amber-900"
                                    : "border-blue-200 bg-blue-50/70 text-blue-900 motion-safe:animate-pulse"
                          }`}
                        >
                          <div className="font-semibold">{step.label}</div>
                          <div className="mt-0.5 text-[10px] opacity-85">{step.detail}</div>
                        </div>
                        {idx < healingSteps.length - 1 && (
                          <ArrowRight className="my-auto hidden h-3.5 w-3.5 shrink-0 text-slate-300 sm:block" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Before vs After Reputation Comparison Chart */}
              {chartData.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-slate-900">
                        Before vs After Reputation Mean (Recent Runs)
                      </h3>
                      <p className="text-[10px] text-slate-500">
                        Red marks attributable negative trust deltas only; unchanged trust remains
                        neutral slate.
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                        Before
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" />
                        Unchanged
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm bg-red-600" />
                        Penalized
                      </span>
                    </div>
                  </div>

                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="name" stroke="#64748B" fontSize={10} />
                        <YAxis domain={[0, 1]} stroke="#64748B" fontSize={10} />
                        <Tooltip
                          formatter={(val, key) => [Number(val ?? 0).toFixed(3), String(key)]}
                          contentStyle={{
                            backgroundColor: "#FFFFFF",
                            border: "1px solid #E2E8F0",
                            borderRadius: 6,
                            fontSize: 11,
                          }}
                        />
                        <Bar dataKey="Before" fill="#CBD5E1" radius={[3, 3, 0, 0]} />
                        <Bar dataKey="After" radius={[3, 3, 0, 0]}>
                          {chartData.map((entry) => (
                            <Cell
                              key={entry.id}
                              fill={entry.isNegative ? "#DC2626" : "#2563EB"}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Detailed Evidence Drawer */}
      {drawerOpen && activeRun && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Evidence Drawer · {labelForType(activeRun.attack_type)}
                </h3>
                <div className="font-mono text-[10px] text-slate-500">{activeRun.id}</div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 text-xs">
              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                  Observed Audit Events ({activeRun.audit_event_types.length})
                </div>
                {activeRun.audit_event_types.length === 0 ? (
                  <p className="text-[11px] text-slate-400">No audit event types recorded.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {activeRun.audit_event_types.map((ev) => (
                      <span
                        key={ev}
                        className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[10px] text-blue-700"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                  <div className="font-sans text-[10px] text-slate-400">Trust Before</div>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {activeRun.trust_before.mean?.toFixed(4) ?? "—"}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    α={activeRun.trust_before.alpha ?? "—"} · β=
                    {activeRun.trust_before.beta ?? "—"}
                  </div>
                </div>
                <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                  <div className="font-sans text-[10px] text-slate-400">Trust After</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      (trustDelta(activeRun) ?? 0) < -0.0001
                        ? "text-red-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {activeRun.trust_after.mean?.toFixed(4) ?? "—"}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    α={activeRun.trust_after.alpha ?? "—"} · β={activeRun.trust_after.beta ?? "—"}
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Technical Response Payload
                  </span>
                  <button
                    type="button"
                    onClick={() => copyPayload(activeRun)}
                    className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    {copiedId === activeRun.id ? (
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
                <pre className="max-h-96 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[10px] leading-relaxed text-slate-700">
                  {JSON.stringify(activeRun.actual_response, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
