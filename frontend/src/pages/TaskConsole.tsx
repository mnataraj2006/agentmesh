import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { OctagonX, Play, Radio } from "lucide-react";
import { api, type WorkflowDetail } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useWorkflowSocket } from "../lib/useWorkflowSocket";
import { AuthRequiredBanner, EmptyState, Panel, StatusBadge } from "../components/ui";

function toneForStatus(status: string): "ok" | "warn" | "crit" | "info" | "neutral" {
  if (status === "completed" || status === "recovered") return "ok";
  if (status === "cancelled" || status === "failed" || status === "timed_out") return "crit";
  if (status === "running" || status === "scheduled" || status === "assigned" || status === "accepted") return "info";
  return "neutral";
}

export function TaskConsole() {
  const { apiKey, isAuthenticated } = useAuth();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const workflowsQ = useQuery({
    queryKey: ["workflows", apiKey],
    queryFn: () => api.listWorkflows(apiKey),
    enabled: isAuthenticated,
    refetchInterval: 2000,
  });

  const workflows = workflowsQ.data ?? [];
  const activeWf: WorkflowDetail | null =
    workflows.find((w) => w.id === selectedId) ?? workflows[0] ?? null;

  const { status: wsStatus, liveEvents } = useWorkflowSocket(activeWf?.id ?? null, apiKey);

  const runDemoMut = useMutation({
    mutationFn: (scenario: "discrepancy" | "clean") =>
      api.runInvoiceDemo({ scenario, step_delay_seconds: 1.0 }, apiKey),
    onSuccess: (res) => {
      setSelectedId(res.workflow_id);
      setNotice(
        `Queued async signed worker (PID ${res.worker_pid ?? "external"}) for ${res.workflow_id} — mode '${res.execution_mode}'.`
      );
      void qc.invalidateQueries({ queryKey: ["workflows", apiKey] });
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => setNotice(`Error: ${err.message}`),
  });

  const cancelMut = useMutation({
    mutationFn: (wfId: string) =>
      api.cancelWorkflow(wfId, "Emergency cancellation from Task Console", apiKey),
    onSuccess: (res) => {
      setNotice(`Workflow ${res.id} cancelled; late results are blocked.`);
      void qc.invalidateQueries({ queryKey: ["workflows", apiKey] });
    },
    onError: (err: Error) => setNotice(`Error: ${err.message}`),
  });

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold tracking-tight text-slate-900">Task Console</h1>
        <AuthRequiredBanner feature="workflow creation, live WebSocket events, and cancellation" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">
            Task Console
          </h1>
          <p className="text-xs text-slate-500">
            Launch real 3-agent invoice reconciliation workflows (exact Decimal math, STAM auto-discovery, verified receipts).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={runDemoMut.isPending}
            onClick={() => runDemoMut.mutate("clean")}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-500 hover:text-blue-600 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Play className="h-3 w-3" />
            Run Clean Scenario
          </button>
          <button
            type="button"
            disabled={runDemoMut.isPending}
            onClick={() => runDemoMut.mutate("discrepancy")}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Play className="h-3 w-3" />
            {runDemoMut.isPending ? "Running..." : "Run Discrepancy Scenario"}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 font-mono text-[11px] text-blue-900">
          {notice}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title={`Workflows (${workflows.length})`}>
          {workflows.length === 0 ? (
            <EmptyState message="No workflows yet. Launch a scenario above." />
          ) : (
            <div className="max-h-[520px] space-y-1.5 overflow-auto">
              {workflows.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => setSelectedId(wf.id)}
                  className={`w-full rounded-md border px-3 py-2.5 text-left transition cursor-pointer ${
                    activeWf?.id === wf.id
                      ? "border-blue-500/60 bg-blue-50/70"
                      : "border-slate-200 bg-slate-50/60 hover:border-slate-300 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-slate-900">{wf.title}</span>
                    <StatusBadge tone={toneForStatus(wf.status)}>{wf.status}</StatusBadge>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                    <span>{wf.id}</span>
                    <span>{Math.round(wf.progress_percent)}%</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <div className="space-y-4 lg:col-span-2">
          {!activeWf ? (
            <Panel title="Workflow Detail">
              <EmptyState message="Select or run a workflow to inspect DAG progress and results." />
            </Panel>
          ) : (
            <>
              <Panel
                title={`${activeWf.title} · ${activeWf.id}`}
                actions={
                  <>
                    <StatusBadge tone={wsStatus === "live" ? "ok" : "neutral"}>
                      <Radio className="h-2.5 w-2.5" />
                      WS {wsStatus}
                    </StatusBadge>
                    {!["completed", "cancelled"].includes(activeWf.status) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Emergency cancel workflow ${activeWf.id}?`)) {
                            cancelMut.mutate(activeWf.id);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                      >
                        <OctagonX className="h-3 w-3" />
                        Emergency Cancel
                      </button>
                    )}
                  </>
                }
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Progress: <strong className="font-mono text-slate-900 tabular-nums">{activeWf.progress_percent}%</strong></span>
                    <span className="font-mono text-[11px] text-slate-500">ref: {activeWf.task_ref}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${activeWf.progress_percent}%` }}
                    />
                  </div>

                  {/* DAG Waves */}
                  <div className="grid gap-2 pt-2 sm:grid-cols-3">
                    {activeWf.tasks.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-md border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-900">
                            {t.task_key}
                          </span>
                          <StatusBadge tone={toneForStatus(t.status)}>{t.status}</StatusBadge>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600">{t.role_name}</p>
                        <div className="mt-2 space-y-0.5 font-mono text-[10px] text-slate-500">
                          <div>agent: {t.assigned_agent_id ?? "unassigned"}</div>
                          <div>attempt: {t.attempt}/{t.max_attempts} · rec: {t.recovery_status}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </Panel>

              <Panel title="Task Results (Decimal Verified)">
                {activeWf.results.length === 0 ? (
                  <EmptyState message="No task results submitted yet." />
                ) : (
                  <div className="space-y-3">
                    {activeWf.results.map((r) => {
                      const prov = (r.output as Record<string, unknown> | undefined)
                        ?._execution_provenance as
                        | {
                            execution_mode?: string;
                            llm_call_succeeded?: boolean;
                            provider?: string;
                            model?: string | null;
                            selected_tool?: string;
                            rationale?: string;
                            latency_ms?: number;
                            note?: string;
                          }
                        | undefined;
                      return (
                        <div key={r.id} className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs font-medium text-slate-900">
                              {r.task_key} (attempt {r.attempt})
                            </span>
                            <div className="flex items-center gap-2">
                              <StatusBadge tone={prov?.llm_call_succeeded ? "ok" : "info"}>
                                {r.execution_mode}
                              </StatusBadge>
                              <StatusBadge tone={toneForStatus(r.status)}>{r.status}</StatusBadge>
                            </div>
                          </div>

                          {prov && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[10px] text-slate-600">
                              <span>
                                provider:{" "}
                                <strong className="text-slate-900">
                                  {prov.provider ?? "none"}
                                  {prov.model ? `/${prov.model}` : ""}
                                </strong>
                              </span>
                              <span>
                                llm_call:{" "}
                                <strong
                                  className={
                                    prov.llm_call_succeeded ? "text-emerald-700" : "text-slate-500"
                                  }
                                >
                                  {prov.llm_call_succeeded ? "succeeded" : "offline fallback"}
                                </strong>
                              </span>
                              {prov.selected_tool && (
                                <span>
                                  tool: <strong className="text-blue-700">{prov.selected_tool}</strong>
                                </span>
                              )}
                              {typeof prov.latency_ms === "number" && (
                                <span>
                                  latency: <strong className="text-slate-900">{prov.latency_ms.toFixed(2)} ms</strong>
                                </span>
                              )}
                            </div>
                          )}

                          <pre className="mt-2 max-h-40 overflow-auto rounded border border-slate-200 bg-white p-2.5 font-mono text-[10px] text-slate-700">
                            {JSON.stringify(r.output, null, 2)}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Panel>

              {liveEvents.length > 0 && (
                <Panel title="Live WebSocket Events (Single-Use Ticket)">
                  <div className="max-h-40 space-y-1 overflow-auto font-mono text-[10px]">
                    {liveEvents.map((ev) => (
                      <div key={ev.id} className="text-slate-600">
                        <span className="text-blue-600">{ev.event_type}</span> — {ev.message}
                      </div>
                    ))}
                  </div>
                </Panel>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
