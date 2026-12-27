import { useState } from "react";
import { KeyRound, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export function AuthModal() {
  const {
    authModalOpen,
    setAuthModalOpen,
    apiKey,
    authState,
    authError,
    validateAndSetApiKey,
    clearApiKey,
  } = useAuth();
  const [draft, setDraft] = useState(apiKey);

  if (!authModalOpen) return null;

  const isValidating = authState === "validating";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Owner Session Key"
        className="w-full max-w-md rounded-md border border-[#242a35] bg-[#111419] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#242a35] px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#e5e7eb]">
            <KeyRound className="h-4 w-4 text-[#3b82f6]" />
            Owner Session Key
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="text-[#6b7280] hover:text-[#e5e7eb] cursor-pointer"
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
          className="space-y-4 p-4"
        >
          <p className="text-xs leading-relaxed text-[#9ca3af]">
            Paste an operator-provisioned <code className="font-mono text-[#e5e7eb]">X-Owner-API-Key</code>{" "}
            (generated via <code className="font-mono text-[#e5e7eb]">phase2_cli provision-owner</code>).
            Keys are validated server-side via <code className="font-mono text-[#e5e7eb]">/api/v1/auth/me</code>{" "}
            and kept strictly in React memory.
          </p>
          <div>
            <label htmlFor="owner-key-input" className="block text-[11px] font-medium text-[#9ca3af]">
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
              className="mt-1.5 w-full rounded-md border border-[#242a35] bg-[#0b0d10] px-3 py-2 font-mono text-xs text-[#f3f4f6] outline-none focus:border-[#3b82f6] disabled:opacity-60"
            />
          </div>
          {authError && (
            <div className="rounded border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-2 text-[11px] text-[#f87171]">
              {authError}
            </div>
          )}
          <div className="flex items-center justify-between pt-1">
            {apiKey ? (
              <button
                type="button"
                onClick={() => {
                  clearApiKey();
                  setDraft("");
                  setAuthModalOpen(false);
                }}
                className="rounded-md border border-[#ef4444]/40 px-3 py-1.5 text-xs font-medium text-[#f87171] hover:bg-[#ef4444]/10 cursor-pointer"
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
                className="rounded-md border border-[#242a35] px-3 py-1.5 text-xs text-[#9ca3af] hover:bg-[#161a21] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isValidating}
                className="rounded-md bg-[#3b82f6] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#2563eb] disabled:opacity-60 cursor-pointer"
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
