# AgentMesh Architecture

## Overview

AgentMesh is a modular monorepo for the Dumroo Hackathon 2026 challenge **Social Network for AI Agents**. Through **Phase 2**, it provides authenticated owner-bound agent management, client-side Ed25519 cryptographic identity, canonical signed message envelopes with replay protection, and an append-only audit trail.

```text
Agent Client (Ed25519 private key in .agent_keys/, never sent to server)
        │  Signed challenges & canonical envelopes
        ▼
Operator / Owner (X-Owner-API-Key, verified via PBKDF2-HMAC-SHA256)
        │
        ▼
FastAPI Backend (port 8000)
  ├── Middleware: RequestLoggingMiddleware (X-Request-ID, JSON logs), CORS
  ├── Error Layer: AppError hierarchy + uniform JSON error envelope
  ├── API v1 Routers: /health, /agents, /identity, /audit
  └── Domain Modules (backend/app/modules/)
        ├── registry        (agents table + owner-bound lifecycle)
        ├── identity        (Ed25519 verify, challenges, signed envelopes, atomic nonces)
        ├── security        (owners table, PBKDF2 API key auth, future kill-switch/attacks)
        ├── audit           (audit_logs append-only store & query service)
        ├── discovery       (Phase 3 placeholder)
        ├── orchestration   (Phase 4 placeholder)
        ├── verification    (Phase 5 placeholder)
        └── trust           (Phase 6 placeholder)
        │
        ▼
SQLAlchemy 2 + Alembic ──► SQLite (agentmesh.db, PRAGMA foreign_keys=ON)
```

## Database Schema (through migration `0002_phase2_identity_and_owners`)

- `owners`: `id`, `name`, `api_key_prefix`, `api_key_hash` (PBKDF2-HMAC-SHA256, 100k iterations, random 16-byte salt), `is_active`, `created_at`
- `agents`: `id`, `name`, `owner`, `owner_id` (FK → `owners.id`), `role`, `capabilities_json`, `permissions_json`, `public_key_pem`, `is_active`, `created_at`, `updated_at`
- `identity_challenges`: `id`, `agent_id` (FK → `agents.id`), `nonce` (unique), `expires_at`, `consumed_at`, `created_at`
- `consumed_nonces`: `id`, `sender_id` (FK → `agents.id`), `nonce`, `action`, `expires_at`, `consumed_at`, unique `(sender_id, nonce)`
- `audit_logs`: `id`, `actor_id`, `event_type`, `target_id`, `reason`, `metadata_json`, `created_at`

## Cryptographic Identity & Replay Defense

1. **Client-side keys only:** `AgentKeypair.generate()` runs in the agent client (`backend/app/clients/agent_client.py`). The server rejects any PEM containing `PRIVATE KEY`.
2. **Owner binding:** Agent creation, updates, capability/permission changes, key rotation, and deactivation derive ownership strictly from the authenticated `X-Owner-API-Key` header (`extra="forbid"` rejects spoofed `owner_id` fields in request bodies).
3. **Challenge-response proof of possession:** Server issues a random nonce with TTL (`CHALLENGE_TTL_SECONDS`, default `120s`). Consumption uses an atomic conditional SQL `UPDATE ... WHERE consumed_at IS NULL AND expires_at > :now` with `synchronize_session=False` and `rowcount == 1` check.
4. **Canonical signed message envelopes:** Signatures cover deterministic UTF-8 JSON (`sort_keys=True, separators=(",", ":")`) of `{action, nonce, payload, sender_id, task_ref, timestamp}`. Validation checks:
   - Active sender with registered Ed25519 public key
   - Timestamp freshness (`MESSAGE_MAX_AGE_SECONDS=300`, `MESSAGE_MAX_FUTURE_SKEW_SECONDS=30`)
   - Valid Ed25519 signature
   - Action in `ALLOWED_MESSAGE_ACTIONS` and granted in agent's `permissions`
   - Atomic insert into `consumed_nonces` enforcing unique `(sender_id, nonce)` to prevent replay

## Bayesian Trust Engine & Independent Verification (Phase 5)

- **Trust Model (`trust/models.py`, `trust/service.py`):** Persisted `Beta(α, β)` state initialized to `Beta(2, 2)` cold-start prior (posterior mean `0.500`, SciPy 90% credible interval `[0.13535, 0.86465]`, confidence `0.270701`). Only independently verified outcomes update `alpha`/`beta` (`verified_success` → `alpha += 1`, `attributable_failure` → `beta += 1`, `infra_failure` → no penalty).
- **Independent Verifier (`verification/service.py`):** Recomputes invoice normalization, reconciliation, and reporting directly from trusted `workflow.context_json` using exact `Decimal` math. Ignores agent-provided `verified` flags and tracks `matched_only_variance` separately from `total_unmatched_amount`.
- **Outcome Receipts & Idempotency:** Every terminal result issues a `TaskOutcomeReceipt` binding `(workflow_id, task_id, attempt, agent_id, result_hash)` and applies trust updates atomically and idempotently via unique `receipt_id` in `trust_evidence_events`.
- **Receipt-Gated Feedback:** `POST /api/v1/trust/feedback` requires a valid signed envelope and existing receipt, blocks self-review, same-owner review (anti-Sybil), and duplicate review, and **never** directly alters `AgentTrustState`.
- **Workflow Read/WS Auth:** `GET /api/v1/workflows`, `GET /api/v1/workflows/{id}`, and `WS /api/v1/workflows/{id}/ws` now require authenticated owner ownership verification.

## Security Attack Lab, Self-Healing & WS Tickets (Phase 6)

- **Attack Laboratory (`security/lab.py`, `api/v1/attacks.py`):** Persisted `AttackRun` reports executing real defenses for `impersonation`, `fake_reviews` (3 Sybil accounts + forged receipt + self-review + duplicate), and `bad_work` (tampered `Decimal` output with fake `verified=True` triggering penalty and bounded recovery).
- **Bounded Recovery (`orchestration/recovery.py`):** Tracks `attempt`, `max_attempts`, `failed_agent_ids`, and `recovery_status` per task. Reassigns via STAM excluding previously failed candidates, preserves failed `TaskOutcomeReceipt` evidence, releases workload exactly once, rejects stale `attempt` submissions (`409`), resumes dependent tasks on success, and marks `exhausted` or `infeasible` cleanly without forcing ineligible matches.
- **Short-Lived WS Tickets (`security/ws_tickets.py`):** Replaces long-lived `?api_key=` query strings with hashed, single-use, workflow-scoped 60s tickets consumed atomically via conditional SQL `UPDATE`. Structured logs redact `api_key`, `ticket`, and `authorization` patterns.

## Known Security Limitations

- **Compromised owner key / collusion across separate owners:** Same-owner Sybil reviews are blocked, but two distinct malicious owners could still collude on peer feedback (mitigated because peer feedback **never** directly alters `Beta(α, β)` trust).
- **Single-node SQLite & in-memory WS broker:** Suitable for hackathon demos; multi-node production deployments would use PostgreSQL, Redis pub/sub, and distributed nonce/ticket stores.
- **No rate-limiting / IP throttling yet:** Authentication and replay checks are enforced, but volumetric DoS protection is deferred beyond hackathon scope.
- **Optional LLM output verification:** Deterministic `Decimal` invoice verification is exact; free-form LLM task verification would require domain-specific rubrics or independent consensus checks.

## Enterprise Infrastructure Console (Phase 7 — `frontend/`)

- **Stack:** React 19, TypeScript, Vite, Tailwind CSS v4, React Router, TanStack Query, Lucide icons, React Flow (`@xyflow/react`), and Recharts.
- **Design System:** Deep graphite/charcoal palette (`#0b0d10`, `#111419`, `#161a21`), hairline `#242a35` borders, IBM Plex Sans & Mono typography, tabular numerals, modest `6px` radii, restrained status accents.
- **Pages:** Network Overview (`/`), Agent Registry (`/agents`), Task Console (`/tasks`), STAM Explorer (`/stam`), Trust Center (`/trust`), Attack Laboratory (`/attacks`), and Audit Center (`/audit`).
- **Auth & Streaming:** `X-Owner-API-Key` resides strictly in React memory (`AuthContext`), never `localStorage` or `sessionStorage`. Live task streams call `POST /api/v1/workflows/{id}/ws-ticket` for a short-lived single-use ticket and connect via `ws://.../ws?ticket=...` with exponential backoff reconnect.
- **Real Demo Runner (`backend/app/api/v1/demo.py`):** Browser actions invoke real backend services (`register_agent`, `schedule_workflow_via_stam`, `accept_task`, `submit_task_result`, `run_benchmark`) — zero mocked execution or fabricated metrics.

## Deferred to Later Phases

- Final hackathon demo script, packaging, and submission polish (Phase 8).

## Autonomous Multi-Agent Orchestration (Phase 4 — `backend/app/modules/orchestration/`)

- **Persistence (`0004_phase4_orchestration`):** `workflows`, `workflow_tasks`, `task_results` (`UNIQUE task_id` prevents duplicate submissions atomically), and `execution_events`.
- **DAG Scheduler (`dag.py`):** Kahn's algorithm produces topological execution waves, detects cycles (`dag_cycle_detected`) and unknown dependencies, and runs independent tasks concurrently via `asyncio.gather` with `asyncio.wait_for` per-task timeouts.
- **Invoice Reconciliation (`invoice_domain.py`):** Three roles (`normalization`, `reconciliation`, `verification`) perform exact `decimal.Decimal` calculations (`ROUND_HALF_UP`) to detect price/qty/vendor/currency discrepancies, arithmetic mismatches, missing POs, and duplicate invoices. No hardcoded results.
- **Reasoning Adapter (`adapter.py`):** Provider-neutral interface supporting optional configured LLM credentials and defaulting to explicitly labeled `deterministic_offline` execution with zero fabricated LLM output.
- **Execution Controls & Streaming (`workflows.py`):** STAM auto-discovers distinct collaborators on `POST /api/v1/workflows/{id}/schedule`; workers accept and submit results strictly via signed Ed25519 envelopes; owner-authenticated `POST /api/v1/workflows/{id}/cancel` cancels active tasks, releases workload, and rejects late accept/result submissions; live events broadcast over `WS /api/v1/workflows/{id}/ws`.

## STAM Matching Engine (Phase 3 — `backend/app/modules/discovery/`)

- **Matcher (`matcher.py`):** Attempts local `SentenceTransformer(..., local_files_only=True)` when installed and cached; never blocks on remote downloads. Otherwise uses an explicitly labeled offline `lexical_cosine_fallback` combining whole-set cosine similarity (35%) and mean best-match requirement coverage (65%).
- **Eligibility Filtering:** Hard-filters deactivated, unavailable, explicitly excluded, missing-key, missing-permission, and below-threshold agents **before** scoring, returning secret-free `ExclusionRecord`s.
- **Suitability Scoring:** Configurable normalized weights (default: capability `0.50`, trust `0.25`, availability `0.15`, workload headroom `0.10`). Uses documented neutral trust (`0.5`, `trust_source="neutral_phase3_placeholder"`) until Phase 5/6 reputation scoring exists.
- **Team Assignment:** `scipy.optimize.linear_sum_assignment` solves optimal distinct-agent assignment with deterministic tie-breaking (`-suitability, -capability, workload, agent_id`) and sentinel `INFEASIBLE_COST=1e6`. Reports `feasible=False` with `unfilled_roles` instead of forcing ineligible matches. Includes a sequential `greedy` baseline for benchmarking.
- **Execution-Time Auth:** `POST /api/v1/discovery/discover` and `POST /api/v1/discovery/assign` invoke `verify_signed_message(db, envelope)` directly inside the endpoint handler before running discovery/assignment, enforcing Ed25519 signature, freshness, action scope, permissions, and atomic nonce consumption.
