import { useEffect, useState } from "react";
import {
  getHealth,
  getReadiness,
  type HealthResponse,
  type ReadinessResponse,
} from "./lib/api";

type ConnectionState = "loading" | "connected" | "error";

export function App() {
  const [state, setState] = useState<ConnectionState>("loading");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const checkBackend = async () => {
    setState("loading");
    setError(null);
    try {
      const [h, r] = await Promise.all([getHealth(), getReadiness()]);
      setHealth(h);
      setReadiness(r);
      setState("connected");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reach backend API");
      setState("error");
    }
  };

  useEffect(() => {
    void checkBackend();
  }, []);

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-indigo-400">
              Dumroo Hackathon 2026 &middot; Phase 1
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-white">AgentMesh</h1>
            <p className="mt-2 text-sm text-slate-400">
              Secure, trust-aware multi-agent collaboration platform. Foundation shell initialized.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
              state === "connected"
                ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                : state === "loading"
                  ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                  : "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                state === "connected"
                  ? "bg-emerald-400"
                  : state === "loading"
                    ? "bg-amber-400 animate-pulse"
                    : "bg-rose-400"
              }`}
            />
            {state === "connected"
              ? "Backend Online"
              : state === "loading"
                ? "Checking..."
                : "Backend Unreachable"}
          </span>
        </div>

        <section className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <p className="text-xs uppercase tracking-wider text-slate-500">API Status</p>
            <p className="mt-1 text-sm font-medium text-slate-100">
              {health ? `${health.service} v${health.version} (${health.status})` : "—"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {health ? `Phase: ${health.phase}` : "Waiting for response..."}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <p className="text-xs uppercase tracking-wider text-slate-500">Database</p>
            <p className="mt-1 text-sm font-medium text-slate-100">
              {readiness ? readiness.database : "—"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {readiness ? `Readiness: ${readiness.status}` : "SQLite probe pending"}
            </p>
          </div>
        </section>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        {health && (
          <section className="mt-6">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Foundation Modules Initialized
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {health.modules.map((mod) => (
                <span
                  key={mod}
                  className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-xs font-mono text-slate-300"
                >
                  {mod}
                </span>
              ))}
            </div>
          </section>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-slate-800 pt-4">
          <p className="text-xs text-slate-500">
            Workflows, trust scoring, and attack demos begin in Phase 2.
          </p>
          <button
            type="button"
            onClick={() => void checkBackend()}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-700 cursor-pointer"
          >
            Re-check API
          </button>
        </div>
      </div>
    </main>
  );
}

export default App;
