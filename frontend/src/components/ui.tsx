import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`am-card rounded-xl ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
          <div>
            {title && (
              <h2 className="text-[13px] font-semibold tracking-tight text-[#0F172A]">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-[11.5px] text-[#64748B]">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-5">{children}</div>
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
    ok: "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]",
    warn: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
    crit: "border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]",
    info: "border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]",
    neutral: "border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium tracking-wide ${styles[tone]}`}
    >
      {children}
    </span>
  );
}

export function MetricTile({
  label,
  value,
  sub,
  icon,
  tone = "default",
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon?: ReactNode;
  tone?: "default" | "error" | "ok";
}) {
  const valueClass =
    tone === "error"
      ? "text-[#DC2626]"
      : tone === "ok"
        ? "text-[#059669]"
        : "text-[#0F172A]";

  return (
    <div className="am-card rounded-xl px-5 py-4 transition hover:border-[#CBD5E1]">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11.5px] font-medium text-[#64748B]">{label}</p>
        {icon && (
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#2563EB]">
            {icon}
          </div>
        )}
      </div>
      <p
        className={`mt-2 font-[var(--font-heading)] text-2xl font-bold tracking-tight tabular-nums ${valueClass}`}
      >
        {value}
      </p>
      {sub && <p className="mt-1 text-[11.5px] text-[#64748B]">{sub}</p>}
    </div>
  );
}

export function AuthRequiredBanner({ feature }: { feature: string }) {
  const { setAuthModalOpen } = useAuth();
  return (
    <div className="am-card flex flex-col items-center justify-center rounded-xl px-6 py-14 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB]">
        <Lock className="h-5 w-5" />
      </div>
      <p className="mt-4 font-[var(--font-heading)] text-[15px] font-semibold text-[#0F172A]">
        Owner authentication required
      </p>
      <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-[#64748B]">
        Enter your operator-provisioned{" "}
        <code className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11.5px] text-[#0F172A]">
          X-Owner-API-Key
        </code>{" "}
        to access {feature}. Keys are validated server-side and kept strictly in memory.
      </p>
      <button
        type="button"
        onClick={() => setAuthModalOpen(true)}
        className="mt-5 rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1D4ED8] cursor-pointer"
      >
        Connect Owner Key
      </button>
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-8 text-center text-[12px] text-[#64748B]">
      {message}
    </div>
  );
}
