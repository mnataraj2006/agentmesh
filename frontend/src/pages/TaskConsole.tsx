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
        <h1 className="text-lg font-semibold tracking-tight text-white">Task Console</h1>
        <AuthRequiredBanner feature="workflow creation, live WebSocket events, and cancellation" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Task Console
          </h1>
          <p className="text-xs text-[#9ca3af]">
            Launch real 3-agent invoice reconciliation workflows (exact Decimal math, STAM auto-discovery, verified receipts).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={runDemoMut.isPending}
            onClick={() => runDemoMut.mutate("clean")}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#242a35] bg-[#161a21] px-3 py-1.5 text-xs font-medium text-[#e5e7eb] hover:border-[#3b82f6] disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-3 w-3" />
            Run Clean Scenario
          </button>
          <button
            type="button"
            disabled={runDemoMut.isPending}
            onClick={() => runDemoMut.mutate("discrepancy")}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#3b82f6] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2563eb] disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-3 w-3" />
            {runDemoMut.isPending ? "Running..." : "Run Discrepancy Scenario"}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded border border-[#242a35] bg-[#161a21] px-3 py-2 font-mono text-[11px] text-[#e5e7eb]">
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
                  className={`w-full rounded border px-3 py-2 text-left transition cursor-pointer ${
                    activeWf?.id === wf.id
                      ? "border-[#3b82f6]/60 bg-[#161a21]"
                      : "border-[#242a35] bg-[#0b0d10] hover:border-[#2c3340]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-white">{wf.title}</span>
                    <StatusBadge tone={toneForStatus(wf.status)}>{wf.status}</StatusBadge>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#6b7280] tabular-nums">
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
                        className="inline-flex items-center gap-1 rounded border border-[#ef4444]/40 bg-[#ef4444]/10 px-2.5 py-1 text-[11px] font-medium text-[#f87171] hover:bg-[#ef4444]/20 cursor-pointer"
                      >
                        <OctagonX className="h-3 w-3" />
                        Emergency Cancel
                      </button>
                    )}
                  </>
                }
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-[#9ca3af]">
                    <span>Progress: <strong className="font-mono text-white tabular-nums">{activeWf.progress_percent}%</strong></span>
                    <span className="font-mono text-[11px]">ref: {activeWf.task_ref}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-[#242a35]">
                    <div
                      className="h-full bg-[#10b981] transition-all"
                      style={{ width: `${activeWf.progress_percent}%` }}
                    />
                  </div>

                  {/* DAG Waves */}
                  <div className="grid gap-2 pt-2 sm:grid-cols-3">
                    {activeWf.tasks.map((t) => (
                      <div
                        key={t.id}
                        className="rounded border border-[#242a35] bg-[#0b0d10] p-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[11px] font-semibold text-white">
                            {t.task_key}
                          </span>
                          <StatusBadge tone={toneForStatus(t.status)}>{t.status}</StatusBadge>
                        </div>
                        <p className="mt-1 text-[11px] text-[#9ca3af]">{t.role_name}</p>
                        <div className="mt-2 space-y-0.5 font-mono text-[10px] text-[#6b7280]">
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
                    {activeWf.results.map((r) => (
                      <div key={r.id} className="rounded border border-[#242a35] bg-[#0b0d10] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-xs font-medium text-white">
                            {r.task_key} (attempt {r.attempt})
                          </span>
                          <div className="flex items-center gap-2">
                            <StatusBadge tone="info">{r.execution_mode}</StatusBadge>
                            <StatusBadge tone={toneForStatus(r.status)}>{r.status}</StatusBadge>
                          </div>
                        </div>
                        <pre className="mt-2 max-h-40 overflow-auto rounded bg-[#111419] p-2 font-mono text-[10px] text-[#9ca3af]">
                          {JSON.stringify(r.output, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              {liveEvents.length > 0 && (
                <Panel title="Live WebSocket Events (Single-Use Ticket)">
                  <div className="max-h-40 space-y-1 overflow-auto font-mono text-[10px]">
                    {liveEvents.map((ev) => (
                      <div key={ev.id} className="text-[#9ca3af]">
                        <span className="text-[#60a5fa]">{ev.event_type}</span> — {ev.message}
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
