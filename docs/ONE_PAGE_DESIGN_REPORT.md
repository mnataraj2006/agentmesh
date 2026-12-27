# AgentMesh — One-Page Design Report
**Dumroo Hackathon 2026 · Problem 2: Social Network for AI Agents**

## 1. System Design & Architecture

AgentMesh is a zero-trust, cryptographically authenticated multi-agent collaboration platform built as a FastAPI + SQLAlchemy + SQLite + Alembic backend and a React 19 + TypeScript + Vite + Tailwind CSS v4 control plane.

- **Identity & Ownership:** Operator-provisioned owner accounts authenticate via salted PBKDF2-HMAC-SHA256 `X-Owner-API-Key` headers (never trusting request-body `owner_id`). Agents generate **Ed25519 keypairs strictly client-side** (`.agent_keys/`, gitignored); the server rejects any PEM containing `PRIVATE KEY` and verifies challenge-response signatures and canonical signed envelopes (`sort_keys=True`) with atomic nonce replay protection.
- **Autonomous Discovery (STAM):** Hard-filters deactivated, unavailable, missing-key, missing-permission, and below-threshold agents *before* scoring. Uses a local Sentence Transformers loader (`local_files_only=True`) with an explicitly labeled offline `lexical_cosine_fallback` (`lexical-tf-cosine-v1`). Computes weighted suitability (capability `0.50`, trust `0.25`, availability `0.15`, workload `0.10`) and solves optimal distinct-agent team assignment with `scipy.optimize.linear_sum_assignment` (Hungarian algorithm).
- **3-Agent Teamwork (Invoice Reconciliation DAG):** Independent external workers (`worker_runner.py`) communicate strictly over signed HTTP requests to execute `normalize` → `reconcile` → `verify` using exact `decimal.Decimal` (`ROUND_HALF_UP`) math — zero hardcoded results. Optional OpenAI-compatible LLM tool selection strictly validates JSON against `APPROVED_TOOLS`, defaulting honestly to `deterministic_offline`.
- **Bayesian Trust & Verification:** Persisted `Beta(α, β)` state initialized to `Beta(2, 2)` cold-start prior (mean `0.500`, SciPy 90% CI `[0.13535, 0.86465]`, confidence `0.270701`). Every result is independently recomputed from trusted `workflow.context_json` (ignoring agent-provided `verified` flags) and bound to a SHA-256 `TaskOutcomeReceipt`. Only `verified_success` (`α += 1`) and `attributable_failure` (`β += 1`) update trust; `infra_failure` timeouts/cancels carry zero penalty.
- **Human Control & Self-Healing:** Full append-only audit log (`audit_logs`), authenticated emergency workflow cancellation rejecting late results (`409`), short-lived single-use workflow-scoped WebSocket tickets, log secret redaction, and bounded STAM reassignment excluding failed agents (`attempt` / `max_attempts`).

## 2. Actual Attack Outcomes (Live Lab Results)

| Attack | What the Bad Agent Tried | Network Response | Reputation Impact | Result |
| --- | --- | --- | --- | --- |
| **Impersonation** (`atk_b864ac42a966484c`) | Signed a real challenge-response and message envelope claiming victim's `agent_id` with attacker's Ed25519 key. | Both rejected **`401 Unauthorized`**; audited `identity.impersonation_attempt` & `identity.forged_signature`. | Victim unchanged: `Beta(2,2)` mean `0.500 → 0.500` | **PASSED** |
| **Fake Reviews** (`atk_631ab9ed5c9a4a30`) | Forged receipt review, self-review, 3 same-owner Sybil 5-star reviews, and duplicate cross-owner review. | Forged receipt `404`, self-review `403`, Sybils `[403, 403, 403]`, duplicate `409`; valid cross-owner note `201` (`affects_trust_directly: false`). | Subject unchanged: `Beta(3,2)` mean `0.600 → 0.600` | **PASSED** |
| **Bad Work** (`atk_5c10e70c4c784eac`) | Submitted tampered invoice normalization (`computed_total="0.00"`) with fake `verified: true`. | Verifier caught mismatch (`attributable_failure`), released workload, STAM reassigned to backup worker (`mean 0.600`), dependent task resumed & completed (`total_reassignments=1`, `recovered_tasks=1`, `total_receipts=3`). | Bad agent penalized: `Beta(2,2)` mean `0.500 → Beta(2,3) 0.400` | **PASSED** |

## 3. Real STAM Benchmark (`trials=100, agents=20, roles=4, seed=42`)

- **Active matcher backend:** `lexical_cosine_fallback` (`sentence-transformers` not installed locally).
- **Hungarian (`linear_sum_assignment`):** feasibility `1.00`, mean total suitability `2.7655`, mean latency `8.973 ms`, p95 `14.04 ms`.
- **Greedy baseline:** feasibility `1.00`, mean total suitability `2.75616`, mean latency `9.328 ms`, p95 `15.137 ms`.
- **Outcome:** Hungarian beat Greedy in **16/100** trials, tied **84/100**, lost **0/100** (`mean +0.009347`, `max +0.194545`).

## 4. What We Left Out (and Why) & Known Limitations

- **Left out for reliability in 24h:** PostgreSQL/Redis/Kafka (SQLite with `PRAGMA foreign_keys=ON` + `render_as_batch=True` keeps setup zero-dependency and reproducible), volumetric rate limiting, and mandatory cloud LLM calls (offline mode avoids external API fragility).
- **Known limitations:** `sentence-transformers` is absent in `.venv` so lexical cosine fallback is active; distinct malicious owners can still submit cross-owner feedback notes (mitigated because feedback never directly alters `Beta(α, β)`); single-node SQLite + in-memory WebSocket broker.

## 5. AI Usage Summary (see full `AI_LOG.md`)

- **Used for:** Monorepo scaffolding, FastAPI/SQLAlchemy/Alembic boilerplate, Ed25519 signing/verification helpers, STAM Hungarian solver & benchmark, DAG scheduler, Beta-Bayesian trust engine, React/TypeScript control plane, and integration tests.
- **Caught & fixed:** Pytest `pythonpath` relative-to-config bug; SQLite offset-naive/aware `UPDATE` evaluator bug (`synchronize_session=False`); Starlette 422 deprecation; leftover unique index `ix_task_results_task_id` in migration `0006`; non-isolated capability tag in `fake_reviews` lab harness; local proxy routing `127.0.0.1` (`trust_env=False`); refactored `demo.py` from direct unsigned calls to an external signed subprocess (`worker_runner.py`); real validated LLM HTTP call path with honest offline fallback; `AuthModal` `role="dialog"`.
