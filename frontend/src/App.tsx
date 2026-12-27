import { BrowserRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./context/AuthContext";
import { Layout } from "./components/Layout";
import { NetworkOverview } from "./pages/NetworkOverview";
import { AgentRegistry } from "./pages/AgentRegistry";
import { TaskConsole } from "./pages/TaskConsole";
import { StamExplorer } from "./pages/StamExplorer";
import { TrustCenter } from "./pages/TrustCenter";
import { AttackLaboratory } from "./pages/AttackLaboratory";
import { AuditCenter } from "./pages/AuditCenter";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5000,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Layout>
            <Routes>
              <Route path="/" element={<NetworkOverview />} />
              <Route path="/agents" element={<AgentRegistry />} />
              <Route path="/tasks" element={<TaskConsole />} />
              <Route path="/stam" element={<StamExplorer />} />
              <Route path="/trust" element={<TrustCenter />} />
              <Route path="/attacks" element={<AttackLaboratory />} />
              <Route path="/audit" element={<AuditCenter />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
