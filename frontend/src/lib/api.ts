export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  environment: string;
  phase: string;
  timestamp: string;
  modules: string[];
}

export interface ReadinessResponse {
  status: string;
  database: string;
  timestamp: string;
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://127.0.0.1:8000";

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status} ${response.statusText})`);
  }
  return response.json() as Promise<T>;
}

export function getHealth(): Promise<HealthResponse> {
  return fetchJson<HealthResponse>("/api/v1/health");
}

export function getReadiness(): Promise<ReadinessResponse> {
  return fetchJson<ReadinessResponse>("/api/v1/health/ready");
}
