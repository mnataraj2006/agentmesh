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
    <div className="min-h-screen bg-[#F8F9FB] text-[#0B1220] flex lg:h-[100dvh] lg:overflow-hidden">
      <AuthModal />

      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#0B1220]/30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Understated Flat Enterprise Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-56 border-r border-[#E5E7EB] bg-white flex flex-col transition-transform lg:static lg:h-full lg:shrink-0 lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-12 items-center justify-between border-b border-[#E5E7EB] px-4">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-[3px] bg-[#0B1220] font-mono text-[10px] font-medium text-white">
              AM
            </span>
            <span className="text-[13px] font-semibold tracking-tight text-[#0B1220]">
              AgentMesh
            </span>
          </div>
          <button
            type="button"
            className="p-1 text-[#6B7280] hover:text-[#0B1220] lg:hidden cursor-pointer"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 py-3">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 border-l-2 px-4 py-2 text-[12.5px] transition ${
                  isActive
                    ? "border-[#1D4ED8] bg-[#F8F9FB] font-medium text-[#0B1220]"
                    : "border-transparent font-normal text-[#4B5563] hover:bg-[#F8F9FB] hover:text-[#0B1220]"
                }`
              }
            >
              <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        {/* Flat Runtime Readout */}
        <div className="border-t border-[#E5E7EB] px-4 py-3 text-[11px]">
          <div className="flex items-center justify-between text-[#6B7280]">
            <span className="text-[10px] font-medium uppercase tracking-wider">Runtime</span>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                healthQuery.isError
                  ? "bg-[#B91C1C]"
                  : isHealthy
                    ? "bg-[#047857]"
                    : "bg-[#B45309]"
              }`}
            />
          </div>
          <div className="mt-1.5 font-mono text-[10.5px] text-[#0B1220]">
            {healthQuery.isLoading
              ? "checking..."
              : healthQuery.isError
                ? "unavailable"
                : (healthQuery.data?.execution_mode ?? "unknown")}
          </div>
          <div
            className="mt-0.5 truncate font-mono text-[10px] text-[#6B7280]"
            title={healthQuery.data?.matcher_backend ?? ""}
          >
            {healthQuery.isLoading
              ? "checking..."
              : healthQuery.isError
                ? "unavailable"
                : (healthQuery.data?.matcher_backend ?? "unknown")}
          </div>
          <div className="mt-1.5 font-mono text-[10px] text-[#9CA3AF]">
            {healthQuery.data
              ? `v${healthQuery.data.version} / ${healthQuery.data.environment}`
              : "offline"}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="p-1 text-[#4B5563] hover:text-[#0B1220] lg:hidden cursor-pointer"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-3 text-[11.5px] text-[#4B5563]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isHealthy
                      ? "bg-[#047857]"
                      : healthQuery.isError || readyQuery.isError
                        ? "bg-[#B91C1C]"
                        : "bg-[#B45309]"
                  }`}
                />
                <span>
                  {isHealthy
                    ? "API online"
                    : healthQuery.isError || readyQuery.isError
                      ? "API error"
                      : "Checking"}
                </span>
              </span>
              <span className="hidden text-[#D1D5DB] sm:inline">/</span>
              <span className="hidden font-mono text-[11px] text-[#6B7280] sm:inline">
                db:{readyQuery.isError ? "error" : (readyQuery.data?.database ?? "checking")}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1 text-[11.5px] font-medium transition cursor-pointer ${
              isAuthenticated
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                : authState === "invalid"
                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                  : "border-[#D1D5DB] bg-white text-[#0B1220] hover:border-[#1D4ED8] hover:text-[#1D4ED8]"
            }`}
          >
            <KeyRound className="h-3 w-3" />
            {isAuthenticated
              ? ownerName ?? "Verified owner"
              : authState === "validating"
                ? "Validating..."
                : authState === "invalid"
                  ? "Key rejected"
                  : "Connect owner key"}
          </button>
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-auto p-4 lg:overflow-hidden lg:p-5">
          {children}
        </main>
      </div>
    </div>
  );
}
