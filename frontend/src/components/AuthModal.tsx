import { useState } from "react";
import { KeyRound, ShieldCheck, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export function AuthModal() {
  const {
    authModalOpen,
    setAuthModalOpen,
    apiKey,
    ownerName,
    authState,
    authError,
    validateAndSetApiKey,
    clearApiKey,
  } = useAuth();
  const [draft, setDraft] = useState(apiKey);

  if (!authModalOpen) return null;

  const isValidating = authState === "validating";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Owner Session Key"
        className="w-full max-w-md rounded-xl border border-[#E2E8F0] bg-white"
        style={{ boxShadow: "var(--am-shadow-modal)" }}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex items-center gap-2 font-[var(--font-heading)] text-[14px] font-semibold text-[#0F172A]">
            <KeyRound className="h-4 w-4 text-[#2563EB]" />
            Owner Session Key
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="rounded-md p-1 text-[#64748B] transition hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
            aria-label="Close authentication modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await validateAndSetApiKey(draft);
            if (ok) {
              setDraft("");
              setAuthModalOpen(false);
            }
          }}
          className="space-y-4 p-5"
        >
          <p className="text-[12.5px] leading-relaxed text-[#475569]">
            Paste an operator-provisioned{" "}
            <code className="rounded bg-[#F1F5F9] px-1 py-0.5 font-mono text-[11px] text-[#0F172A]">
              X-Owner-API-Key
            </code>{" "}
            (minted via{" "}
            <code className="rounded bg-[#F1F5F9] px-1 py-0.5 font-mono text-[11px] text-[#0F172A]">
              phase2_cli provision-owner
            </code>
            ). Validated server-side via{" "}
            <code className="rounded bg-[#F1F5F9] px-1 py-0.5 font-mono text-[11px] text-[#0F172A]">
              /api/v1/auth/me
            </code>{" "}
            and kept strictly in React memory.
          </p>

          {ownerName && (
            <div className="flex items-center gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[12px] text-[#059669]">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>
                Active session verified as <strong>{ownerName}</strong>
              </span>
            </div>
          )}

          <div>
            <label htmlFor="owner-key-input" className="block text-[12px] font-medium text-[#334155]">
              API Key
            </label>
            <input
              id="owner-key-input"
              type="password"
              autoComplete="off"
              disabled={isValidating}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="amk_..."
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 font-mono text-xs text-[#0F172A] outline-none transition focus:border-[#2563EB] focus:bg-white focus:ring-2 focus:ring-[#2563EB]/15 disabled:opacity-60"
            />
          </div>

          {authError && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[11.5px] text-[#DC2626]">
              {authError}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            {apiKey ? (
              <button
                type="button"
                onClick={() => {
                  clearApiKey();
                  setDraft("");
                  setAuthModalOpen(false);
                }}
                className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-xs font-medium text-[#DC2626] transition hover:bg-[#FEE2E2] cursor-pointer"
              >
                Clear Session
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] transition hover:bg-[#F8FAFC] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isValidating}
                className="rounded-lg bg-[#2563EB] px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#1D4ED8] disabled:opacity-60 cursor-pointer"
              >
                {isValidating ? "Validating..." : "Validate & Connect"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
