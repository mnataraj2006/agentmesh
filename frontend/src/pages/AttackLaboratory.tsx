import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type AttackRun } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthRequiredBanner, EmptyState, Panel, StatusBadge } from "../components/ui";

const ATTACK_OPTIONS: Array<{
  type: "impersonation" | "fake_reviews" | "bad_work" | "all";
  label: string;
}> = [
  { type: "impersonation", label: "Run Impersonation" },
  { type: "fake_reviews", label: "Run Fake Reviews" },
  { type: "bad_work", label: "Run Bad Work" },
  { type: "all", label: "Run All 3 Attacks" },
];

export function AttackLaboratory() {
  const { apiKey, isAuthenticated } = useAuth();
  const qc = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);

  const historyQ = useQuery({
    queryKey: ["attacks", apiKey],
    queryFn: () => api.listAttacks(apiKey),
    enabled: isAuthenticated,
  });

  const runMut = useMutation({
    mutationFn: (type: "impersonation" | "fake_reviews" | "bad_work" | "all") =>
      api.runAttack(type, apiKey),
    onSuccess: (res) => {
      if ("runs" in res) {
        setNotice(`Executed ${res.total} real attack harnesses — ${res.passed}/${res.total} defenses passed.`);
      } else {
        setNotice(`Executed '${res.attack_type}' — defense ${res.passed ? "PASSED" : "FAILED"}.`);
      }
      void qc.invalidateQueries({ queryKey: ["attacks", apiKey] });
      void qc.invalidateQueries({ queryKey: ["agents"] });
    },
    onError: (err: Error) => setNotice(`Error: ${err.message}`),
  });

  if (!isAuthenticated) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold tracking-tight text-white">Attack Laboratory</h1>
        <AuthRequiredBanner feature="executing live attack harnesses and viewing persisted defense reports" />
      </div>
    );
  }

  const runs: AttackRun[] = historyQ.data ?? [];
  const chartData = runs.slice(0, 6).map((r) => ({
    name: `${r.attack_type} (${r.id.slice(-4)})`,
    Before: r.trust_before.mean ?? 0,
    After: r.trust_after.mean ?? 0,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">Attack Laboratory</h1>
          <p className="text-xs text-[#9ca3af]">
            Reproducible isolated harnesses exercising real Ed25519, anti-Sybil, independent verifier, and STAM self-healing controls.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {ATTACK_OPTIONS.map((opt) => (
            <button
              key={opt.type}
              type="button"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate(opt.type)}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50 cursor-pointer ${
                opt.type === "all"
                  ? "bg-[#ef4444]/85 text-white hover:bg-[#dc2626]"
                  : "border border-[#242a35] bg-[#161a21] text-[#e5e7eb] hover:border-[#ef4444]/50"
              }`}
            >
              <ShieldAlert className="h-3 w-3" />
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="rounded border border-[#242a35] bg-[#161a21] px-3 py-2 font-mono text-[11px] text-[#e5e7eb]">
          {notice}
        </div>
      )}

      {chartData.length > 0 && (
        <Panel title="Before vs After Beta Trust Mean (Recent Runs)">
          <div className="h-52 rounded border border-[#242a35] bg-[#0b0d10] p-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1f2530" />
                <XAxis dataKey="name" stroke="#6b7280" fontSize={10} />
                <YAxis domain={[0, 1]} stroke="#6b7280" fontSize={10} />
                <Tooltip contentStyle={{ backgroundColor: "#111419", border: "1px solid #242a35", fontSize: 11 }} />
                <Bar dataKey="Before" fill="#4b5563" radius={[3, 3, 0, 0]} />
                <Bar dataKey="After" fill="#ef4444" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}

      <Panel title={`Persisted Attack Reports (${runs.length})`}>
        {runs.length === 0 ? (
          <EmptyState message="No attack runs executed yet. Trigger an attack above." />
        ) : (
          <div className="space-y-3">
            {runs.map((r) => (
              <div key={r.id} className="rounded border border-[#242a35] bg-[#0b0d10] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-white">{r.attack_type}</span>
                    <span className="font-mono text-[10px] text-[#6b7280]">{r.id}</span>
                  </div>
                  <StatusBadge tone={r.passed ? "ok" : "crit"}>
                    {r.passed ? "DEFENSE PASSED" : "FAILED"}
                  </StatusBadge>
                </div>
                <p className="mt-1.5 text-[#e5e7eb]">{r.summary}</p>
                <div className="mt-2 grid gap-2 text-[11px] text-[#9ca3af] sm:grid-cols-2">
                  <div>
                    <span className="font-mono text-[10px] uppercase text-[#6b7280]">Trust Before → After: </span>
                    <span className="font-mono text-white">
                      {r.trust_before.mean?.toFixed(3) ?? "—"} → {r.trust_after.mean?.toFixed(3) ?? "—"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {r.audit_event_types.map((ev) => (
                      <span
                        key={ev}
                        className="rounded border border-[#242a35] bg-[#111419] px-1.5 py-0.5 font-mono text-[9px] text-[#60a5fa]"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
