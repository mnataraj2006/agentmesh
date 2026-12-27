# AI Log

Tracks how AI tools were used during AgentMesh development, what went wrong, and what was changed or rejected (required by Dumroo Hackathon 2026 Problem 2 submission rules).

## Phase 1 — Foundation Setup (2026-12-27)

### What AI Was Used For
- Designing the modular monorepo layout (`backend`, `frontend`, `tests`, `docs`).
- Generating FastAPI core infrastructure: Pydantic settings, SQLAlchemy SQLite connection, Alembic initial migration (`0001_initial_schema`), centralized error handlers, and structured JSON logging middleware.
- Creating placeholder contracts for the 8 domain modules.
- Initializing the React + TypeScript + Vite + Tailwind CSS v4 frontend with a minimal backend connectivity check.
- Writing basic smoke tests.

### What It Got Wrong / Needed Adjustment
- Initial `backend/pyproject.toml` set pytest `pythonpath = ["backend"]` and `testpaths = ["tests"]`, causing `ModuleNotFoundError: No module named 'app'` when invoked via `pytest -c backend/pyproject.toml`. Fixed to `pythonpath = ["."]` and `testpaths = ["../tests"]`.

### What Was Changed or Rejected
- Kept Phase 1 minimal without speculative trust algorithms, mock agent workflows, or heavy UI.
- Used SQLite with `render_as_batch=True` in Alembic instead of PostgreSQL/Docker overhead.

## Phase 2 — Registry, Owner Auth & Cryptographic Identity (2026-12-27)

### What AI Was Used For
- Implementing operator-provisioned owner accounts with PBKDF2-HMAC-SHA256 API key hashing (`X-Owner-API-Key`).
- Implementing full agent lifecycle APIs bound strictly to the authenticated owner (`extra="forbid"` to reject spoofed owner fields).
- Building the agent-side Ed25519 client (`backend/app/clients/agent_client.py`), server-side public-key verification (`crypto.py`), single-use expiring challenge-response, and canonical signed message envelopes with atomic nonce replay protection.
- Adding real append-only audit events and authenticated `GET /api/v1/audit/events`.
- Writing Alembic migration `0002_phase2_identity_and_owners`, the reproducible Phase 2 CLI (`backend/app/cli/phase2_cli.py`), and integration tests.

### What It Got Wrong / Needed Adjustment
1. **SQLAlchemy atomic update evaluator bug on SQLite:** `update(IdentityChallenge).where(..., expires_at > now)` failed in tests with `TypeError: can't compare offset-naive and offset-aware datetimes` because SQLAlchemy's default `synchronize_session="evaluate"` compared an offset-naive SQLite-loaded timestamp against timezone-aware `now` in Python. Fixed by adding `.execution_options(synchronize_session=False)` and `db.expire(challenge)` after verifying `result.rowcount == 1`.
2. **Starlette 422 deprecation warning:** `status.HTTP_422_UNPROCESSABLE_ENTITY` triggered a deprecation warning in Starlette 1.11.2. Fixed to `status.HTTP_422_UNPROCESSABLE_CONTENT` in `backend/app/core/errors.py`.
3. **CLI localhost proxy issue:** The shell environment sets `HTTP_PROXY=http://127.0.0.1:62717` with empty `NO_PROXY`, causing `httpx.Client()` to route `127.0.0.1:8000` through the proxy and receive an empty response. Fixed by setting `trust_env=False` on the CLI's local `httpx.Client` and handling non-JSON error bodies safely.
4. **Remaining pytest warning:** `StarletteDeprecationWarning: Using httpx with starlette.testclient is deprecated; install httpx2 instead.` Documented in `README.md` rather than introducing an unrequested `httpx2` dependency.

### What Was Changed or Rejected
- Rejected storing or generating any agent private keys on the server; private keys live strictly client-side in gitignored `.agent_keys/`.
- Restored the original eight-phase roadmap in `PROGRESS.md` as requested.

## Phase 3 — STAM (Secure Trust-Aware Agent Matching) (2026-12-27)

### What AI Was Used For
- Designing and implementing structured task/role requirement schemas, hard eligibility filtering, configurable suitability scoring with documented neutral trust (`0.5`), deterministic tie-breaking, and secret-free explainability (`backend/app/modules/discovery/`).
- Implementing `CapabilityMatcher` with local-only Sentence Transformers loading (`local_files_only=True`) and an explicitly labeled `lexical_cosine_fallback`.
- Implementing optimal distinct-agent assignment with `scipy.optimize.linear_sum_assignment` and a sequential `greedy` baseline.
- Adding `is_available` and `current_workload` via Alembic migration `0003_phase3_agent_availability` and owner-authenticated `PUT /api/v1/agents/{agent_id}/availability`.
- Adding signed-message-authenticated `POST /api/v1/discovery/discover` and `POST /api/v1/discovery/assign` enforcing verification at execution time.
- Building `backend/app/cli/stam_benchmark.py` and Phase 3 integration tests (`tests/test_phase3_stam.py`).

### What It Got Wrong / Needed Adjustment
- Initial `test_hungarian_beats_greedy_for_distinct_team_assignment` fixture gave the focused specialist (`agt_b`) a low workload (`0.2`), so the lexical matcher rewarded its higher focus score over the generalist (`agt_a`) and even Greedy succeeded. Adjusted `agt_b.current_workload=0.95` with two capabilities so Greedy truly chooses `agt_a` first and leaves `data_analyst` infeasible, proving Hungarian recovers a feasible optimal team.

### What Was Changed or Rejected
- Did not install `sentence-transformers`/PyTorch or download Hugging Face weights at runtime, keeping Phase 3 fast, offline-safe, and reproducible while labeling the active fallback explicitly.
- Did not fabricate historical trust scores; all eligible agents receive documented neutral trust `0.5` until Phase 5/6.

## Phase 4 — Autonomous Multi-Agent Task Orchestration (2026-12-27)

### What AI Was Used For
- Designing and implementing persistent `workflows`, `workflow_tasks`, `task_results`, and `execution_events` tables and migration `0004_phase4_orchestration`.
- Building the Kahn topological DAG scheduler with cycle detection, `asyncio` wave concurrency, and timeouts (`dag.py`).
- Implementing genuine `Decimal` invoice normalization, PO reconciliation, and independent verification (`invoice_domain.py`), plus the provider-neutral `ReasoningAdapter` (`adapter.py`).
- Implementing signed-message workflow scheduling (via STAM auto-discovery), task acceptance, result submission with atomic duplicate prevention, workload tracking, human cancellation, and WebSocket event streaming (`service.py`, `events.py`, `workflows.py`).
- Writing `phase4_demo.py` and integration tests (`tests/test_phase4_orchestration.py`).

### What It Got Wrong / Needed Adjustment
- The first version of `phase4_demo.py` kept newly generated worker private keys only in an in-memory dict, which caused a `KeyError` on a second live run when STAM legitimately auto-discovered a previously registered worker from the first run instead of the newly created one. Updated `phase4_demo.py` to persist and load worker keys from the gitignored `.agent_keys/` directory.

### What Was Changed or Rejected
- Kept LLM execution strictly optional and explicitly labeled offline execution as `deterministic_offline` rather than fabricating LLM prose.

## Phase 5 — Bayesian Trust Engine & Independent Verification (2026-12-27)

### What AI Was Used For
- Implementing persistent `Beta(2, 2)` Bayesian trust states, SciPy 90% credible intervals, idempotent receipt-bound evidence updates, and receipt-gated feedback (`backend/app/modules/trust/`).
- Implementing independent `Decimal`-based output verification against trusted `workflow.context_json` that ignores agent-provided `verified` flags and distinguishes `matched_only_variance` from `total_unmatched_amount` (`backend/app/modules/verification/service.py`).
- Replacing STAM's neutral placeholder with real persisted trust scores and confidence metadata.
- Securing `GET /api/v1/workflows`, `GET /api/v1/workflows/{id}`, and `WS /api/v1/workflows/{id}/ws` with owner authentication and ownership checks.
- Adding migration `0005_phase5_trust_and_verification`, `phase5_demo.py`, and integration tests (`tests/test_phase5_trust_verification.py`).

### What It Got Wrong / Needed Adjustment
- An earlier docstring rounded `Beta(2, 2)`'s 90% credible interval to `[0.1466, 0.8534]` instead of SciPy's exact `[0.13535, 0.86465]`; aligned `PRIOR_POLICY_NOTE` to SciPy's computed values.
- One Phase 3 test (`test_discovery_eligibility_and_explainable_scores`) still asserted `trust_source == "neutral_phase3_placeholder"`, which correctly changed to `"beta_prior_cold_start"` after Phase 5 wired real trust into STAM; updated that assertion.

### What Was Changed or Rejected
- Enforced zero direct trust effect for peer feedback reviews (`affects_trust_directly=False`); only independently verified task outcome receipts may update `alpha`/`beta`.

## Phase 6 — Security Attack Lab & Self-Healing Collaboration (2026-12-27)

### What AI Was Used For
- Building isolated attack harnesses (`backend/app/modules/security/lab.py`) and authenticated attack APIs (`backend/app/api/v1/attacks.py`) for `impersonation`, `fake_reviews`, and `bad_work`.
- Implementing bounded automatic STAM task reassignment, stale-attempt rejection, infra-timeout handling, and recovery metrics (`backend/app/modules/orchestration/recovery.py`).
- Replacing long-lived WebSocket `?api_key=` query auth with hashed single-use workflow-scoped tickets (`ws_tickets.py`) and adding secret redaction in `core/logging.py`.
- Writing Alembic migration `0006_phase6_security_and_recovery`, `phase6_demo.py`, and integration tests (`tests/test_phase6_attacks_recovery.py`).

### What It Got Wrong / Needed Adjustment
1. **Leftover unique index on `task_results.task_id`:** Migration `0006` initially dropped `uq_task_results_task_id` without dropping the separate unique index `ix_task_results_task_id` created in `0004`, which caused `UNIQUE constraint failed: task_results.task_id` on attempt 2 in the real migrated SQLite DB (even though fresh `create_all()` tests passed). Fixed `0006` to drop & recreate `ix_task_results_task_id` as `unique=False` and verified a full `downgrade` + `upgrade` roundtrip.
2. **Non-isolated capability tag in `fake_reviews` lab harness:** Reusing the static capability string `"lab_fake_review_norm"` caused STAM on a second run to select an earlier run's higher-trust agent instead of the newly provisioned `subject`, letting `subject` and `sybils` legally review a *different* owner's receipt. Fixed to use a unique per-run tag `f"lab_fake_review_norm_{tag}"`, after which all 3/3 attacks passed cleanly.

### What Was Changed or Rejected
- Explicitly documented honest security limitations (cross-owner collusion, single-node SQLite/in-memory WS broker, no volumetric rate limiting yet) in `ARCHITECTURE.md`.

## Phase 7 — Frontend Command Center (2026-12-27)

### What AI Was Used For
- Designing and implementing the graphite/charcoal enterprise console across 7 pages (`NetworkOverview`, `AgentRegistry`, `TaskConsole`, `StamExplorer`, `TrustCenter`, `AttackLaboratory`, `AuditCenter`).
- Adding strictly in-memory `AuthContext`/`AuthModal`, typed API client (`api.ts`), and single-use ticket WebSocket hook (`useWorkflowSocket.ts`).
- Adding minimal owner-authenticated demo endpoints (`backend/app/api/v1/demo.py`) so UI actions execute genuine signed workflows, live STAM previews, and benchmarks.
- Running Vite proxy WebSocket forwarding (`ws: true`), frontend `typecheck` + production build, and live end-to-end API verification.

### What It Got Wrong / Needed Adjustment
- No TypeScript or build errors occurred on the initial build. Vite emitted a non-blocking informational notice about bundle chunk size (>500 kB due to Recharts + React Flow); code-splitting is deferred to Phase 8 polish.
- Browser subagent visual click-through was not executed in this turn; instead, every backend route backing the UI was verified live through the Vite dev proxy (`127.0.0.1:5173`).

### What Was Changed or Rejected
- Avoided generic purple/gradient AI dashboard styling and avoided storing `X-Owner-API-Key` in `localStorage` or `sessionStorage`.

## Pre-Submission Hardening Audit (2026-12-27)

### Defects Found & Fixed
1. **Unimplemented LLM call path in `orchestration/adapter.py`:** Previously returned a placeholder note when LLM env vars were set. Implemented a real OpenAI-compatible HTTP `/chat/completions` call with strict JSON validation against `APPROVED_TOOLS`; falls back honestly to `deterministic_offline` (`llm_call_succeeded=False`) on unconfigured, failed, malformed, or unapproved responses.
2. **Direct unsigned service calls & private key generation in `api/v1/demo.py`:** Previously generated ephemeral Ed25519 keys inside the FastAPI server and called `accept_task` / `submit_task_result` directly. Refactored into an independent external subprocess (`backend/app/cli/worker_runner.py`) that holds keys strictly client-side in `.agent_keys/` and communicates exclusively via signed HTTP requests. Owner API key is passed via env var (`AGENTMESH_WORKER_OWNER_KEY`), never CLI argv.
3. **Unique per-run capability tags in demo:** Replaced random per-run capability suffixes with a reusable multi-candidate pool (`seed-registry`: 1 coordinator + 2 normalizers + 2 reconcilers + 2 verifiers) so STAM genuinely selects between multiple eligible candidates using capabilities, Beta-Bayesian trust, availability, and workload.
4. **Synchronous UI demo execution:** `POST /api/v1/demo/invoice-workflow` now returns `202 Accepted` and launches `worker_runner.py` asynchronously with configurable `step_delay_seconds` so operators can observe live DAG progress and trigger emergency cancellation mid-flight.
5. **Accessibility polish:** Browser click-through found `AuthModal` lacked `role="dialog"`; added `role="dialog" aria-modal="true" aria-label="Owner Session Key"`.

### Honest Remaining Limitations
- `sentence-transformers` is not installed in the local `.venv` (`ModuleNotFoundError`), so STAM honestly runs and labels `lexical_cosine_fallback` (`lexical-tf-cosine-v1`) rather than dense neural embeddings.
- Browser click-through verified all 7 pages, live API/DB status, React Flow topology, 92-agent registry table, and Auth Modal on desktop (`1280x800`) and mobile (`649x625`) with 0 console errors and 0 HTTP >=400 errors; authenticated interactive flows (workflow launch/cancel, attack lab, trust history) were verified end-to-end via live HTTP calls against the running server without injecting raw secrets into browser subagent prompts.

## Final Validation, Light-Theme Redesign, NVIDIA NIM & Sentence Transformers (2026-12-27)

### Completed Enhancements
- Redesigned **Agent Registry**, **Task Console**, **STAM Explorer**, **Trust Center**, **Attack Laboratory**, and **Audit Center** into a unified light-themed enterprise console matching **Network Overview** (`#F6F8FB`, white surfaces, `#0F172A` text, `#2563EB` accent, viewport-fit internal scrolling).
- Prepared clean isolated demo DB (`backend/agentmesh_demo.db`) and keys dir (`.agent_keys_demo/`), preserving historical backups; hid synthetic `lab-*` accounts from default registry view (`include_synthetic=false`).
- Enabled live **NVIDIA NIM** (`nvidia/nemotron-3.5-lightning-30b-a3b`) validated tool selection via `ReasoningAdapter` with `latency_ms` tracking, `_execution_provenance` persistence, and honest `deterministic_offline` fallback.
- Installed CPU PyTorch (`torch-2.16.0+cpu`) and `sentence-transformers-6.3.0`; pre-cached `sentence-transformers/all-MiniLM-L6-v2` locally with `batch_encode(...)`, bounded cache, and `similarity_batch(...)` (`78.57%` accuracy / `0.46 ms` warm vs `42.86%` lexical).

### Final Validation Catch & Fix
- **Caught:** With `sentence_transformers` enabled and higher persisted trust on a real worker, `fake_reviews` in `backend/app/modules/security/lab.py` assigned the synthetic workflow task to an existing trusted worker instead of the isolated cold-start `lab-fb-subj-*` agent.
- **Fixed:** Added a unique per-run permission (`lab.fake_review.{tag}`) to hard eligibility filtering so the harness stays isolated regardless of matcher backend or trust state; re-ran all 3 attacks → **`3/3 PASSED`**.
- **Verified:** Clean workflow (`wf_18818d9967d04dc1`, 3/3 LLM calls), discrepancy workflow (`wf_712a284c61da49c9`, 3/3 LLM calls & verified receipts), emergency cancel (`wf_8ef39f832a4e45ac`, `200 cancelled`), auth reject (`401`), WS ticket (`201`, TTL `60s`), `pytest` **`31 passed, 0 warnings`**, frontend `typecheck` & `build` **`0 errors`**, and secret audit clean.
