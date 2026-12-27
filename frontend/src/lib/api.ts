export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  phase: string;
  execution_mode: string;
  matcher_backend: string;
  timestamp: string;
  modules: string[];
}

export interface AuthMeResponse {
  authenticated: boolean;
  owner_id: string;
  name: string;
}

export interface ReadinessResponse {
  status: string;
  database: string;
  timestamp: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  owner: string;
  owner_id: string | null;
  role: string;
  capabilities: string[];
  permissions: string[];
  public_key_pem: string | null;
  key_fingerprint: string | null;
  is_active: boolean;
  is_available: boolean;
  current_workload: number;
  created_at: string;
  updated_at: string;
}

export interface AgentTrust {
  agent_id: string;
  alpha: number;
  beta: number;
  verified_successes: number;
  attributable_failures: number;
  infra_failures: number;
  posterior_mean: number;
  ci_low: number;
  ci_high: number;
  confidence: number;
  is_cold_start: boolean;
  trust_source: string;
  prior_policy: string;
  updated_at: string | null;
}

export interface TrustHistoryEvent {
  id: string;
  agent_id: string;
  receipt_id: string;
  workflow_id: string;
  task_id: string;
  attempt: number;
  outcome: string;
  alpha_before: number;
  beta_before: number;
  alpha_after: number;
  beta_after: number;
  posterior_mean_after: number;
  reason: string;
  created_at: string;
}

export interface OutcomeReceipt {
  id: string;
  workflow_id: string;
  task_id: string;
  attempt: number;
  agent_id: string;
  result_id: string | null;
  result_hash: string;
  verification_status: string;
  verdict_summary: string;
  checks: Record<string, unknown>;
  issued_at: string;
}

export interface FeedbackReview {
  id: string;
  receipt_id: string;
  reviewer_agent_id: string;
  reviewer_owner_id: string;
  subject_agent_id: string;
  subject_owner_id: string;
  rating: number;
  comment: string;
  affects_trust_directly: boolean;
  created_at: string;
}

export interface WorkflowTask {
  id: string;
  task_key: string;
  role_name: string;
  description: string | null;
  required_capabilities: string[];
  required_permissions: string[];
  depends_on: string[];
  status: string;
  assigned_agent_id: string | null;
  assignment_score: number | null;
  attempt: number;
  max_attempts: number;
  failed_agent_ids: string[];
  recovery_status: string;
  timeout_seconds: number;
  error_message: string | null;
}

export interface TaskResult {
  id: string;
  task_id: string;
  task_key: string;
  attempt: number;
  agent_id: string;
  status: string;
  execution_mode: string;
  output: Record<string, unknown>;
  submitted_at: string;
}

export interface ExecutionEvent {
  id: string;
  workflow_id: string;
  task_id: string | null;
  event_type: string;
  actor_id: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface WorkflowDetail {
  id: string;
  task_ref: string;
  title: string;
  description: string | null;
  owner_id: string;
  coordinator_agent_id: string | null;
  status: string;
  cancel_requested: boolean;
  timeout_seconds: number;
  progress_percent: number;
  dag_levels: string[][];
  context: Record<string, unknown>;
  tasks: WorkflowTask[];
  results: TaskResult[];
  events: ExecutionEvent[];
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface AttackRun {
  id: string;
  owner_id: string;
  attack_type: string;
  attempted_action: string;
  expected_defense: string;
  actual_response: Record<string, unknown>;
  audit_event_types: string[];
  affected_agent_id: string | null;
  victim_agent_id: string | null;
  trust_before: { alpha?: number; beta?: number; mean?: number };
  trust_after: { alpha?: number; beta?: number; mean?: number };
  passed: boolean;
  summary: string;
  created_at: string;
}

export interface AuditEvent {
  id: string;
  actor_id: string;
  event_type: string;
  target_id: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface StamScoreBreakdown {
  capability_score: number;
  trust_score: number;
  trust_source: string;
  trust_ci_low: number | null;
  trust_ci_high: number | null;
  trust_confidence: number | null;
  availability_score: number;
  workload_score: number;
  suitability_score: number;
  weights_used: Record<string, number>;
}

export interface StamCandidateMatch {
  agent_id: string;
  agent_name: string;
  agent_role: string;
  capabilities: string[];
  permissions: string[];
  is_available: boolean;
  current_workload: number;
  score: StamScoreBreakdown;
  selection_reason: string;
}

export interface StamExclusionRecord {
  agent_id: string;
  agent_name: string;
  role_name: string;
  reason: string;
  details: string;
}

export interface StamRoleDiscoveryResult {
  role_name: string;
  required_capabilities: string[];
  required_permissions: string[];
  eligible_count: number;
  candidates: StamCandidateMatch[];
  exclusions: StamExclusionRecord[];
}

export interface StamDiscoveryResponse {
  task_ref: string;
  title: string;
  requester_agent_id: string;
  matcher_backend: string;
  matcher_model: string;
  matcher_note: string;
  trust_policy: string;
  weights_used: Record<string, number>;
  roles: StamRoleDiscoveryResult[];
}

export interface StamRoleAssignment {
  role_name: string;
  agent_id: string;
  agent_name: string;
  agent_role: string;
  score: StamScoreBreakdown;
  selection_reason: string;
}

export interface StamTeamAssignmentResponse {
  task_ref: string;
  title: string;
  requester_agent_id: string;
  algorithm: "hungarian" | "greedy";
  feasible: boolean;
  total_suitability_score: number;
  mean_suitability_score: number;
  assignments: StamRoleAssignment[];
  unfilled_roles: string[];
  exclusions: StamExclusionRecord[];
  reason: string;
  matcher_backend: string;
  matcher_model: string;
  matcher_note: string;
  trust_policy: string;
  weights_used: Record<string, number>;
}

export interface StamPreviewResponse {
  discovery: StamDiscoveryResponse;
  assignment: StamTeamAssignmentResponse;
}

export interface StamBenchmarkResult {
  config: {
    trials: number;
    agents_per_trial: number;
    roles_per_task: number;
    seed: number;
    matcher_backend: string;
  };
  hungarian: {
    feasible_trials: number;
    feasibility_rate: number;
    mean_total_suitability_both_feasible: number;
    mean_latency_ms: number;
    p95_latency_ms: number;
  };
  greedy: {
    feasible_trials: number;
    feasibility_rate: number;
    mean_total_suitability_both_feasible: number;
    mean_latency_ms: number;
    p95_latency_ms: number;
  };
  comparison: {
    both_feasible_trials: number;
    hungarian_wins_score: number;
    hungarian_wins_feasibility: number;
    ties: number;
    greedy_wins_score: number;
    mean_score_advantage_hungarian: number;
    max_score_advantage_hungarian: number;
  };
}

const API_BASE = "";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  apiKey?: string
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (apiKey) {
    headers["X-Owner-API-Key"] = apiKey;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    let message = `HTTP ${res.status} ${res.statusText}`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(message, res.status);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<HealthResponse>("/api/v1/health"),
  readiness: () => request<ReadinessResponse>("/api/v1/health/ready"),
  authMe: (key: string) => request<AuthMeResponse>("/api/v1/auth/me", {}, key),

  listAgents: () => request<AgentProfile[]>("/api/v1/agents"),
  updateAvailability: (agentId: string, is_available: boolean, current_workload: number, key: string) =>
    request<AgentProfile>(
      `/api/v1/agents/${agentId}/availability`,
      { method: "PUT", body: JSON.stringify({ is_available, current_workload }) },
      key
    ),
  deactivateAgent: (agentId: string, key: string) =>
    request<AgentProfile>(`/api/v1/agents/${agentId}/deactivate`, { method: "POST" }, key),

  listWorkflows: (key: string) => request<WorkflowDetail[]>("/api/v1/workflows", {}, key),
  getWorkflow: (id: string, key: string) => request<WorkflowDetail>(`/api/v1/workflows/${id}`, {}, key),
  cancelWorkflow: (id: string, reason: string, key: string) =>
    request<WorkflowDetail>(
      `/api/v1/workflows/${id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) },
      key
    ),
  issueWsTicket: (id: string, key: string) =>
    request<{ ticket: string; workflow_id: string; expires_at: string; ttl_seconds: number }>(
      `/api/v1/workflows/${id}/ws-ticket`,
      { method: "POST" },
      key
    ),

  getTrust: (agentId: string, key: string) => request<AgentTrust>(`/api/v1/trust/agents/${agentId}`, {}, key),
  getTrustHistory: (agentId: string, key: string) =>
    request<TrustHistoryEvent[]>(`/api/v1/trust/agents/${agentId}/history`, {}, key),
  getTrustEvidence: (agentId: string, key: string) =>
    request<OutcomeReceipt[]>(`/api/v1/trust/agents/${agentId}/evidence`, {}, key),
  getTrustFeedback: (agentId: string, key: string) =>
    request<FeedbackReview[]>(`/api/v1/trust/agents/${agentId}/feedback`, {}, key),

  runAttack: (type: "impersonation" | "fake_reviews" | "bad_work" | "all", key: string) =>
    request<AttackRun | { total: number; passed: number; runs: AttackRun[] }>(
      `/api/v1/security/attacks/${type}/run`,
      { method: "POST" },
      key
    ),
  listAttacks: (key: string) => request<AttackRun[]>("/api/v1/security/attacks", {}, key),

  listAuditEvents: (key: string, params?: { event_type?: string; actor_id?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.event_type) qs.set("event_type", params.event_type);
    if (params?.actor_id) qs.set("actor_id", params.actor_id);
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<AuditEvent[]>(`/api/v1/audit/events${suffix}`, {}, key);
  },

  runInvoiceDemo: (
    payload: {
      scenario: "discrepancy" | "clean";
      title?: string;
      step_delay_seconds?: number;
      custom_payload?: Record<string, unknown>;
    },
    key: string
  ) =>
    request<{
      workflow_id: string;
      status: string;
      execution_mode: string;
      worker_pid?: number;
      step_delay_seconds?: number;
      workflow: WorkflowDetail;
    }>("/api/v1/demo/invoice-workflow", { method: "POST", body: JSON.stringify(payload) }, key),

  runStamBenchmark: (
    payload: { trials: number; agents: number; roles: number; seed: number },
    key: string
  ) =>
    request<StamBenchmarkResult>(
      "/api/v1/demo/stam-benchmark",
      { method: "POST", body: JSON.stringify(payload) },
      key
    ),

  runStamPreview: (payload: Record<string, unknown>, key: string) =>
    request<StamPreviewResponse>(
      "/api/v1/demo/stam-preview",
      { method: "POST", body: JSON.stringify(payload) },
      key
    ),
};

export function getHealth() {
  return api.health();
}
export function getReadiness() {
  return api.readiness();
}
