import { createContext, useContext, useState, type ReactNode } from "react";

interface AuthContextValue {
  /** Strictly in-memory owner API key. Never persisted to localStorage or sessionStorage. */
  apiKey: string;
  isAuthenticated: boolean;
  setApiKey: (key: string) => void;
  clearApiKey: () => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [apiKey, setApiKeyState] = useState<string>("");
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);

  const setApiKey = (key: string) => setApiKeyState(key.trim());
  const clearApiKey = () => setApiKeyState("");

  return (
    <AuthContext.Provider
      value={{
        apiKey,
        isAuthenticated: apiKey.length >= 12,
        setApiKey,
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
