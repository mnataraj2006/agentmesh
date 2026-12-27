# AgentMesh — One-Page Design Report
**Dumroo Hackathon 2026 · Problem 2: Social Network for AI Agents**

## 1. System Design & Architecture

AgentMesh is a zero-trust, cryptographically authenticated multi-agent collaboration platform built with FastAPI, SQLAlchemy, SQLite, Alembic, and a light-themed React 19 + TypeScript + Vite + Tailwind CSS v4 control plane (7 pages: Network Overview, Agent Registry, Task Console, STAM Explorer, Trust Center, Attack Laboratory, Audit Center).

- **Identity & Ownership:** Operator-provisioned owners authenticate with salted PBKDF2-HMAC-SHA256 `X-Owner-API-Key` headers (never trusting request-body `owner_id`). Agents generate **Ed25519 keypairs strictly client-side** (`.agent_keys_demo/`, gitignored); the server rejects any PEM containing `PRIVATE KEY` and verifies challenge-response signatures and canonical signed envelopes (`sort_keys=True`) with atomic nonce replay protection.
- **Autonomous Discovery (STAM):** Hard-filters deactivated, unavailable, missing-key, missing-permission, and below-threshold agents *before* scoring. Uses a locally cached **`sentence-transformers/all-MiniLM-L6-v2`** model (`local_files_only=True`, 384-dim normalized embeddings, bounded cache, batched `similarity_batch`) with an explicitly labeled offline `lexical_cosine_fallback`. Scores suitability (capability `0.50`, trust `0.25`, availability `0.15`, workload `0.10`) and solves optimal distinct-agent assignment via `scipy.optimize.linear_sum_assignment` (Hungarian).
- **3-Agent Teamwork (NVIDIA NIM + Deterministic Tools):** Independent external workers (`worker_runner.py`) communicate strictly over signed HTTP requests to run `normalize` → `reconcile` → `verify` using exact `decimal.Decimal` (`ROUND_HALF_UP`) math. `ReasoningAdapter` executes real OpenAI-compatible calls to **NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b`)**, validating structured JSON against `APPROVED_TOOLS` and recording `_execution_provenance` (model, selected tool, latency_ms, call status). Timeouts, 429 rate limits, or invalid responses fall back honestly to `deterministic_offline`.
- **Bayesian Trust & Verification:** Persisted `Beta(α, β)` initialized to `Beta(2, 2)` (mean `0.500`, SciPy 90% CI `[0.13535, 0.86465]`, confidence `0.270701`). Results are independently recomputed from trusted workflow inputs and bound to a SHA-256 `TaskOutcomeReceipt`. Only `verified_success` (`+1 α`) and `attributable_failure` (`+1 β`) alter trust; `infra_failure` timeouts/cancels carry zero penalty. Peer feedback is receipt-gated and audit-only.
- **Self-Healing & Human Control:** Append-only audit log (`audit_logs`), emergency cancellation rejecting late results (`409`), single-use workflow-scoped WebSocket tickets (`TTL 60s`), secret redaction, and bounded STAM reassignment excluding failed agents.

## 2. Verified Live Results (`sentence_transformers` + NVIDIA NIM)

- **3-Agent Signed Workflows:** Both **clean** (`wf_18818d9967d04dc1`, `3/3` LLM calls verified) and **discrepancy** (`wf_712a284c61da49c9`: `normalize 5048.54 ms`, `reconcile 5639.16 ms`, `verify 5803.94 ms`, `3/3` `verified_success` receipts) completed at `100%`. Emergency cancellation (`wf_8ef39f832a4e45ac`) returned `200 cancelled`; invalid API key returned `401`; WS ticket issued `201 (TTL 60s)`.
- **Attack Laboratory (`3/3` passed, synthetic `lab-*` accounts isolated from default registry):**
  - **Impersonation** (`atk_182b2b6041d6455e`): Forged challenge & envelope rejected **`401`**; victim untouched (`0.500 → 0.500`). **PASSED**
  - **Fake Reviews** (`atk_3bece32ec75b43c8`): Forged receipt `404`, self-review `403`, 3 Sybils `[403, 403, 403]`, duplicate `409`, cross-owner note `201 (affects_trust_directly: false)`; subject untouched (`0.600 → 0.600`). **PASSED**
  - **Bad Work** (`atk_60604215f24b480f`): Verifier flagged mismatch, penalized attacker (`0.500 → 0.400`), STAM reassigned to backup (`0.600`), downstream task completed & verified (`recovered`). **PASSED**
- **STAM Paraphrase & Assignment Benchmarks:**
  - **Semantic vs Lexical (14 labeled pairs, threshold `0.35`):** `sentence_transformers` **`78.57%`** accuracy (`+0.3156` separation, `361.74 ms` cold / **`0.46 ms` warm**) vs `lexical_cosine_fallback` `42.86%` (`0.0000` separation, `2.61 ms`).
  - **Hungarian vs Greedy (30 trials, 20 agents, 4 roles, seed 42):** Feasibility `1.00` vs `1.00`; Hungarian **5 wins / 25 ties / 0 losses** (`mean +0.0074`).
- **Tests & Build:** `pytest` **`31 passed (0 warnings)`**; frontend `typecheck` & production `build` **`0 errors`**; secret audit clean.

## 3. Omitted Features, Limitations & AI Usage

- **Left out / Limitations:** Single-node SQLite + in-memory WebSocket broker (no PostgreSQL/Redis/Kafka) for zero-dependency reproducibility; no volumetric rate limiting; distinct malicious owners may still post audit-only cross-owner notes (zero trust effect); first server request incurs one-time CPU PyTorch model load latency (~5–15s) before warm sub-millisecond cached scoring.
- **AI Usage (see `AI_LOG.md`):** Assisted with scaffolding, Ed25519 helpers, STAM batching/caching, DAG/trust engines, light-theme UI redesign across all 7 pages, and tests. Caught & fixed during validation: `hf-xet` CAS proxy error (`HF_HUB_DISABLE_XET=1`), `fake_reviews` semantic assignment collision (isolated with unique per-run permission), proxy-safe external HTTPS in `ReasoningAdapter`, Recharts Tooltip typing, and secret-free error labels.
