import { useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Bot,
  FileSearch,
  GitBranch,
  KeyRound,
  Menu,
  Network,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { AuthModal } from "./AuthModal";

const NAV_ITEMS = [
  { to: "/", label: "Network Overview", icon: Network },
  { to: "/agents", label: "Agent Registry", icon: Bot },
  { to: "/tasks", label: "Task Console", icon: GitBranch },
  { to: "/stam", label: "STAM Explorer", icon: Activity },
  { to: "/trust", label: "Trust Center", icon: ShieldCheck },
  { to: "/attacks", label: "Attack Laboratory", icon: ShieldAlert },
  { to: "/audit", label: "Audit Center", icon: FileSearch },
];

export function Layout({ children }: { children: ReactNode }) {
  const { isAuthenticated, ownerName, authState, setAuthModalOpen } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const healthQuery = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 15000,
  });

  const readyQuery = useQuery({
    queryKey: ["readiness"],
    queryFn: api.readiness,
    refetchInterval: 15000,
  });

  const isHealthy = healthQuery.data?.status === "ok" && readyQuery.data?.status === "ready";

  return (
    <div className="min-h-screen bg-[#0b0d10] text-[#e5e7eb] flex">
      <AuthModal />

      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-56 border-r border-[#242a35] bg-[#111419] flex flex-col transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-12 items-center justify-between border-b border-[#242a35] px-4">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded border border-[#3b82f6]/40 bg-[#3b82f6]/15 font-mono text-[11px] font-bold text-[#60a5fa]">
              AM
            </div>
            <div className="leading-none">
              <div className="text-[13px] font-semibold tracking-tight text-white">
                AgentMesh
              </div>
              <div className="font-mono text-[9px] uppercase tracking-widest text-[#6b7280]">
                Control Plane
              </div>
            </div>
          </div>
          <button
            type="button"
            className="text-[#6b7280] lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 p-2">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[12px] font-medium transition ${
                  isActive
                    ? "bg-[#161a21] text-white border border-[#2c3340]"
                    : "text-[#9ca3af] hover:bg-[#161a21]/60 hover:text-[#e5e7eb] border border-transparent"
                }`
              }
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-[#242a35] p-3 text-[10px] text-[#6b7280]">
          <div className="font-mono uppercase tracking-wider text-[#9ca3af]">
            Execution Mode
          </div>
          <div className="mt-1 font-mono text-[#e5e7eb]">
            {healthQuery.isLoading
              ? "checking..."
              : healthQuery.isError
                ? "unavailable"
                : (healthQuery.data?.execution_mode ?? "unknown")}
          </div>
          <div className="mt-0.5 truncate font-mono text-[9px] text-[#6b7280]">
            {healthQuery.isLoading
              ? "matcher: checking..."
              : healthQuery.isError
                ? "matcher: unavailable"
                : `matcher: ${healthQuery.data?.matcher_backend ?? "unknown"}`}
          </div>
          <div className="mt-1">
            {healthQuery.data ? `v${healthQuery.data.version} · ${healthQuery.data.environment}` : "API offline"}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-12 items-center justify-between gap-4 border-b border-[#242a35] bg-[#111419]/95 px-4 backdrop-blur">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="text-[#9ca3af] hover:text-white lg:hidden cursor-pointer"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span
                className={`h-2 w-2 rounded-full ${
                  isHealthy ? "bg-[#10b981]" : "bg-[#f59e0b] animate-pulse"
                }`}
              />
              <span className="text-[#9ca3af]">
                API {isHealthy ? "ONLINE" : "DEGRADED"}
              </span>
              <span className="hidden text-[#242a35] sm:inline">|</span>
              <span className="hidden text-[#6b7280] sm:inline">
                DB: {readyQuery.data?.database ?? "checking"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                isAuthenticated
                  ? "border-[#10b981]/30 bg-[#10b981]/10 text-[#34d399]"
                  : "border-[#242a35] bg-[#161a21] text-[#e5e7eb] hover:border-[#3b82f6]"
              }`}
            >
              <KeyRound className="h-3 w-3" />
              {isAuthenticated
                ? `Owner: ${ownerName ?? "verified"}`
                : authState === "validating"
                  ? "Validating..."
                  : authState === "invalid"
                    ? "Key Rejected — Retry"
                    : "Connect Owner Key"}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-5">{children}</main>
      </div>
    </div>
  );
}
