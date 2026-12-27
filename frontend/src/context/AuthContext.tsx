import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { api, ApiError } from "../lib/api";

export type AuthState = "unauthenticated" | "validating" | "authenticated" | "invalid";

interface AuthContextValue {
  /** Strictly in-memory owner API key. Never persisted to localStorage or sessionStorage. */
  apiKey: string;
  ownerId: string | null;
  ownerName: string | null;
  authState: AuthState;
  authError: string | null;
  isAuthenticated: boolean;
  validateAndSetApiKey: (key: string) => Promise<boolean>;
  clearApiKey: (reason?: string) => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [apiKey, setApiKeyState] = useState<string>("");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [authState, setAuthState] = useState<AuthState>("unauthenticated");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);

  const clearApiKey = useCallback((reason?: string) => {
    setApiKeyState("");
    setOwnerId(null);
    setOwnerName(null);
    setAuthState(reason ? "invalid" : "unauthenticated");
    setAuthError(reason ?? null);
  }, []);

  const validateAndSetApiKey = useCallback(async (rawKey: string): Promise<boolean> => {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      clearApiKey("API key cannot be empty.");
      return false;
    }

    setAuthState("validating");
    setAuthError(null);
    try {
      const me = await api.authMe(trimmed);
      if (!me.authenticated) {
        clearApiKey("Server rejected this owner API key.");
        return false;
      }
      setApiKeyState(trimmed);
      setOwnerId(me.owner_id);
      setOwnerName(me.name);
      setAuthState("authenticated");
      setAuthError(null);
      return true;
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 401
          ? "Invalid or inactive X-Owner-API-Key (rejected by server)."
          : err instanceof Error
            ? `Authentication check failed: ${err.message}`
            : "Unable to validate API key against backend.";
      setApiKeyState("");
      setOwnerId(null);
      setOwnerName(null);
      setAuthState("invalid");
      setAuthError(message);
      return false;
    }
  }, [clearApiKey]);

  return (
    <AuthContext.Provider
      value={{
        apiKey,
        ownerId,
        ownerName,
        authState,
        authError,
        isAuthenticated: authState === "authenticated" && Boolean(apiKey),
        validateAndSetApiKey,
        clearApiKey,
        authModalOpen,
        setAuthModalOpen,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
