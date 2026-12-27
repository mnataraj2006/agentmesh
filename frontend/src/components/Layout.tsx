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
    <div className="min-h-screen bg-[#F6F8FB] text-[#0F172A] flex">
      <AuthModal />

      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#0F172A]/35 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* White Enterprise Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 border-r border-[#E2E8F0] bg-white flex flex-col transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-[#E2E8F0] px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2563EB] font-[var(--font-heading)] text-[12px] font-bold tracking-tight text-white shadow-sm">
              AM
            </div>
            <div className="leading-none">
              <div className="font-[var(--font-heading)] text-[15px] font-bold tracking-tight text-[#0F172A]">
                AgentMesh
              </div>
              <div className="mt-0.5 text-[10px] font-medium uppercase tracking-widest text-[#64748B]">
                Control Plane
              </div>
            </div>
          </div>
          <button
            type="button"
            className="rounded-md p-1 text-[#64748B] hover:bg-[#F1F5F9] lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4">
          <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            Platform
          </div>
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition ${
                  isActive
                    ? "bg-[#EFF6FF] text-[#2563EB] border border-[#BFDBFE]/80"
                    : "text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] border border-transparent"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        {/* Live Backend-Reported Runtime Status */}
        <div className="m-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="font-semibold uppercase tracking-wider text-[10px] text-[#64748B]">
              Runtime
            </span>
            <span
              className={`h-2 w-2 rounded-full ${
                healthQuery.isError
                  ? "bg-[#DC2626]"
                  : isHealthy
                    ? "bg-[#059669]"
                    : "bg-[#D97706] animate-pulse"
              }`}
            />
          </div>
          <div className="mt-2 font-mono text-[11px] font-medium text-[#0F172A]">
            {healthQuery.isLoading
              ? "checking..."
              : healthQuery.isError
                ? "unavailable"
                : (healthQuery.data?.execution_mode ?? "unknown")}
          </div>
          <div className="mt-1 truncate font-mono text-[10px] text-[#64748B]">
            {healthQuery.isLoading
              ? "matcher: checking..."
              : healthQuery.isError
                ? "matcher: unavailable"
                : `matcher: ${healthQuery.data?.matcher_backend ?? "unknown"}`}
          </div>
          <div className="mt-2 border-t border-[#E2E8F0] pt-2 text-[10.5px] text-[#64748B]">
            {healthQuery.data
              ? `v${healthQuery.data.version} · ${healthQuery.data.environment}`
              : "API offline"}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-white/95 px-5 backdrop-blur">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="rounded-md p-1.5 text-[#475569] hover:bg-[#F1F5F9] lg:hidden cursor-pointer"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2.5 text-[12px]">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-medium ${
                  isHealthy
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                    : healthQuery.isError || readyQuery.isError
                      ? "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]"
                      : "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isHealthy
                      ? "bg-[#059669]"
                      : healthQuery.isError || readyQuery.isError
                        ? "bg-[#DC2626]"
                        : "bg-[#D97706] animate-pulse"
                  }`}
                />
                {isHealthy
                  ? "API ONLINE"
                  : healthQuery.isError || readyQuery.isError
                    ? "API ERROR"
                    : "CHECKING"}
              </span>
              <span className="hidden text-[#CBD5E1] sm:inline">|</span>
              <span className="hidden font-mono text-[11px] text-[#64748B] sm:inline">
                DB:{" "}
                <strong className="font-medium text-[#0F172A]">
                  {readyQuery.isError ? "error" : (readyQuery.data?.database ?? "checking")}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] font-medium shadow-xs transition cursor-pointer ${
                isAuthenticated
                  ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]"
                  : authState === "invalid"
                    ? "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2]"
                    : "border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#2563EB] hover:text-[#2563EB]"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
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

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-5 lg:p-7">
          {children}
        </main>
      </div>
    </div>
  );
}
