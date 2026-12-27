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
