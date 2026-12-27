import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export function Panel({
  title,
  actions,
  children,
  className = "",
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-md border border-[#242a35] bg-[#111419] ${className}`}
    >
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-[#242a35] px-4 py-2.5">
          {title && (
            <h2 className="text-[12px] font-semibold uppercase tracking-wider text-[#9ca3af]">
              {title}
            </h2>
          )}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function StatusBadge({
  tone = "neutral",
  children,
}: {
  tone?: "ok" | "warn" | "crit" | "info" | "neutral";
  children: ReactNode;
}) {
  const styles: Record<string, string> = {
    ok: "border-[#10b981]/30 bg-[#10b981]/10 text-[#34d399]",
    warn: "border-[#f59e0b]/30 bg-[#f59e0b]/10 text-[#fbbf24]",
    crit: "border-[#ef4444]/30 bg-[#ef4444]/10 text-[#f87171]",
    info: "border-[#3b82f6]/30 bg-[#3b82f6]/10 text-[#60a5fa]",
    neutral: "border-[#2c3340] bg-[#161a21] text-[#9ca3af]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide ${styles[tone]}`}
    >
      {children}
    </span>
  );
}

export function MetricTile({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <div className="rounded-md border border-[#242a35] bg-[#111419] px-4 py-3">
      <p className="text-[10px] font-medium uppercase tracking-wider text-[#6b7280]">
        {label}
      </p>
      <p className="mt-1 font-mono text-xl font-semibold text-[#f3f4f6] tabular-nums">
        {value}
      </p>
      {sub && <p className="mt-0.5 text-[11px] text-[#6b7280]">{sub}</p>}
    </div>
  );
}

export function AuthRequiredBanner({ feature }: { feature: string }) {
  const { setAuthModalOpen } = useAuth();
  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-[#242a35] bg-[#111419] px-6 py-12 text-center">
      <Lock className="h-6 w-6 text-[#6b7280]" />
      <p className="mt-3 text-sm font-medium text-[#e5e7eb]">
        Owner authentication required
      </p>
      <p className="mt-1 max-w-md text-xs text-[#9ca3af]">
        Enter your operator-provisioned <code className="font-mono text-[#e5e7eb]">X-Owner-API-Key</code>{" "}
        to access {feature}. Keys are kept strictly in memory and never persisted.
      </p>
      <button
        type="button"
        onClick={() => setAuthModalOpen(true)}
        className="mt-4 rounded-md bg-[#3b82f6] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#2563eb] cursor-pointer"
      >
        Connect Owner Key
      </button>
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded border border-dashed border-[#242a35] px-4 py-8 text-center text-xs text-[#6b7280]">
      {message}
    </div>
  );
}
