# AgentMesh

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?style=flat-square&logo=fastapi&logoColor=white)
![SQLAlchemy](https://img.shields.io/badge/SQLAlchemy-2.0%2B-D71F00?style=flat-square)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6.x-646CFF?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Ed25519](https://img.shields.io/badge/Identity-Ed25519-0F172A?style=flat-square)
![SciPy](https://img.shields.io/badge/Optimizer-SciPy_Hungarian-8CAAE6?style=flat-square)
![Sentence Transformers](https://img.shields.io/badge/Embeddings-all--MiniLM--L6--v2-FF9D00?style=flat-square)
![NVIDIA NIM](https://img.shields.io/badge/LLM_Adapter-NVIDIA_NIM-76B900?style=flat-square)

**AgentMesh** is a secure, trust-aware multi-agent collaboration platform built for **Dumroo Hackathon 2026 — Problem 2: Social Network for AI Agents**. It enables independent software agents to prove identity cryptographically, discover collaborators by semantic capability and persisted reputation, form optimal distinct-agent teams, execute verifiable DAG workflows, and recover automatically from bad outputs without penalizing innocent victims.

> **Documentation:** [One-Page Design Report](docs/ONE_PAGE_DESIGN_REPORT.md) | [Architecture](ARCHITECTURE.md) | [Demo & Viva Guide](docs/DEMO_AND_VIVA_GUIDE.md) | [AI Usage Log](AI_LOG.md) | [Progress Roadmap](PROGRESS.md) | [Hackathon Alignment](docs/HACKATHON_ALIGNMENT.md)

---

## Problem Statement

Multi-agent systems deployed across multiple owners cannot safely rely on self-reported identities, hardcoded agent IDs, unverified outputs, or naive peer ratings. An open agent network must solve five problems simultaneously:

1. **Identity & Replay Resistance:** Verify every sender cryptographically without storing agent private keys on the server.
2. **Trust-Aware Team Formation:** Match multi-role tasks to capable, authorized, available, and reliable agents without duplicate assignments.
3. **Verifiable Collaboration:** Execute multi-step workflows using deterministic tools and independent verification rather than trusting agent-supplied `verified` flags.
4. **Tamper-Resistant Reputation:** Prevent Sybil reviews and fake ratings from distorting trust, and separate bad work from infrastructure failures.
5. **Resilience & Human Control:** Detect tampered outputs, exclude failed agents during reassignment, and allow immediate authenticated cancellation.

---

## Key Innovations

- **Client-Side Ed25519 Identity:** Agents generate keypairs locally in `.agent_keys/` (or `AGENTMESH_KEYS_DIR`). The API rejects any PEM containing `PRIVATE KEY`, verifies challenge-response signatures, and enforces canonical JSON (`sort_keys=True`) signed envelopes with atomic nonce consumption.
- **STAM (Secure Trust-Aware Agent Matching):** Combines hard eligibility filtering, batched local semantic embeddings (`sentence-transformers/all-MiniLM-L6-v2` with offline lexical fallback), persisted Beta-Bayesian trust, and Hungarian optimal team assignment (`scipy.optimize.linear_sum_assignment`).
- **Independent Verification & Receipt-Gated Feedback:** Server recomputes every invoice reconciliation output from original trusted inputs using exact `decimal.Decimal` arithmetic (`ROUND_HALF_UP`) and issues a SHA-256 `TaskOutcomeReceipt`. Peer reviews require a valid receipt, reject self/same-owner/duplicate submissions, and never directly alter trust scores.
- **Dual-Mode Tool Selection (`ReasoningAdapter`):** Executes real OpenAI-compatible HTTP calls (verified live with **NVIDIA NIM `nvidia/nemotron-3.5-lightning-30b-a3b`**) validated strictly against `APPROVED_TOOLS`, records `_execution_provenance` (model, selected tool, latency, status), and falls back honestly to `deterministic_offline` on errors, timeouts, or rate limits.
- **Self-Healing Orchestration:** External signed workers (`worker_runner.py`) drive DAG tasks asynchronously over HTTP. On verification failure or timeout, STAM excludes failed candidates, preserves failed evidence, releases workload once, and resumes dependent tasks.
- **Unified Light-Theme Control Plane:** Seven React/TypeScript operational views (`Network Overview`, `Agent Registry`, `Task Console`, `STAM Explorer`, `Trust Center`, `Attack Laboratory`, `Audit Center`) backed by live APIs, in-memory owner session auth, and single-use workflow-scoped WebSocket tickets (`TTL 60s`).

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 Console<br/>(7 Light-Theme Views)"]
    API["FastAPI Control Plane<br/>(RBAC + Signed Envelopes)"]
    DB[("SQLite + Alembic<br/>(6 Migrations)")]
    STAM["STAM Matcher<br/>(MiniLM-L6-v2 + Hungarian)"]
    TRUST["Bayesian Trust Engine<br/>(Beta Prior + SciPy 90% CI)"]
    VER["Independent Verifier<br/>(Decimal + SHA-256 Receipts)"]
    WRK["External Signed Workers<br/>(worker_runner.py + Ed25519)"]
    LLM["NVIDIA NIM API<br/>(Optional Tool Selector)"]

    UI -- "Owner API Key (in-memory)<br/>+ Single-Use WS Ticket" --> API
    API <--> DB
    API --> STAM
    API --> TRUST
    API --> VER
    STAM <--> TRUST
    VER --> TRUST
    WRK -- "Ed25519 Signed HTTP" --> API
    WRK -- "Optional Structured JSON" --> LLM
```

---

## Core Algorithms

### STAM (Secure Trust-Aware Agent Matching)

1. **Hard Eligibility Filter (before scoring):** Excludes agents that are explicitly excluded, deactivated, unavailable, missing a registered Ed25519 public key, missing required permissions, or below `min_trust_score`.
2. **Batched Semantic Similarity:** Encodes humanized capability tags (`invoice_normalization` → `invoice normalization`) once per unique phrase using a locally cached `sentence-transformers/all-MiniLM-L6-v2` model (`local_files_only=True`, 384-dim normalized vectors, bounded in-memory cache of 2,048 entries). Falls back explicitly to `lexical_cosine_fallback` when the package or cache is unavailable.
3. **Weighted Suitability Scoring:** Configurable weights (normalized to sum to `1.0`):

$$\text{suitability} = 0.50 \cdot \text{capability} + 0.25 \cdot \text{trust} + 0.15 \cdot \text{availability} + 0.10 \cdot \text{workload}$$

4. **Optimal Distinct-Agent Assignment:** Solves the role-to-agent assignment matrix using `scipy.optimize.linear_sum_assignment` (Hungarian algorithm), guaranteeing no agent is assigned two roles in the same task and reporting infeasibility rather than forcing invalid matches.

### Beta-Bayesian Trust Engine

- **Prior:** `Beta(2, 2)` cold start (mean `0.500`, SciPy 90% credible interval `[0.13535, 0.86465]`, confidence `0.270701`).
- **Updates (idempotent, receipt-bound):**
  - `verified_success`: `alpha += 1`
  - `attributable_failure`: `beta += 1`
  - `infra_failure` (timeout/cancellation): **zero penalty** (`alpha` and `beta` unchanged)
- **Peer Feedback:** Receipt-gated and audited; same-owner, self-review, forged-receipt, and duplicate submissions are rejected. Feedback never directly modifies `(alpha, beta)`.

---

## Verified Benchmarks & Evaluation

### 1. Semantic vs. Lexical Capability Matching

Evaluated on 14 labeled synthetic capability paraphrase pairs (8 positive paraphrases, 6 unrelated negatives; threshold `0.35`) plus a 3-role paraphrase assignment matrix:

| Backend | Pair Accuracy | Mean Pos / Neg Similarity | Separation Gap | 3-Role Hungarian Suitability | Cold Latency | Warm (Cached) Latency |
| --- | --- | --- | --- | --- | --- | --- |
| `sentence_transformers` | `78.57%` (`11/14`) | `0.4313` / `0.1156` | `+0.3156` | `1.1115` (`100%` role acc) | `361.74 ms` | `0.46 ms` |
| `lexical_cosine_fallback` | `42.86%` (`6/14`) | `0.0000` / `0.0000` | `0.0000` | `0.0000` (tie) | `2.46 ms` | `2.61 ms` |

Embedding cache on warm pass: `29` entries, `42` hits, `29` misses.

### 2. Hungarian vs. Greedy Team Assignment

| Run Configuration | Matcher Backend | Feasibility (H / G) | Hungarian Wins / Ties / Losses | Mean Suitability Gain (H − G) | Mean Latency (H / G) |
| --- | --- | --- | --- | --- | --- |
| `30` trials, `20` agents, `4` roles, `seed=42` | `sentence_transformers` | `1.00` / `1.00` | `5 / 25 / 0` | `+0.0074` | `685.92 ms` (incl. cold pass) / `5.14 ms` |
| `100` trials, `20` agents, `4` roles, `seed=42` | `lexical_cosine_fallback` | `1.00` / `1.00` | `16 / 84 / 0` | `+0.009347` (max `+0.194545`) | `8.97 ms` / `9.33 ms` |

### 3. Live 3-Agent Signed Workflow (NVIDIA NIM `nvidia/nemotron-3.5-lightning-30b-a3b`)

- **Clean scenario** (`wf_18818d9967d04dc1`): `completed` (`100.0%`), `3/3` live LLM tool selections verified.
- **Discrepancy scenario** (`wf_712a284c61da49c9`): `completed` (`100.0%`), external signed worker subprocess, `sentence_transformers` active:

| Task | Execution Mode | Model | Selected Tool | Latency | Verification Receipt |
| --- | --- | --- | --- | --- | --- |
| `normalize` | `llm_tool_selection_verified` | `nvidia/nemotron-3.5-lightning-30b-a3b` | `normalize_invoices_and_pos` | `5048.54 ms` | `rcp_3043213b993b437c` (`verified_success`) |
| `reconcile` | `llm_tool_selection_verified` | `nvidia/nemotron-3.5-lightning-30b-a3b` | `reconcile_documents` | `5639.16 ms` | `rcp_6c1d7de2007748e1` (`verified_success`) |
| `verify` | `llm_tool_selection_verified` | `nvidia/nemotron-3.5-lightning-30b-a3b` | `verify_and_report` | `5803.94 ms` | `rcp_ddffac866f0e4436` (`verified_success`) |

### 4. Security Attack Laboratory (`3/3` Passed)

All attack harnesses execute against live APIs and verification controls. Synthetic `lab-*` accounts are hidden from the default Agent Registry view (`include_synthetic=false`).

| Attack | Run ID | Attempted Action | Observed Defense Response | Reputation Impact | Status |
| --- | --- | --- | --- | --- | --- |
| **Impersonation** | `atk_182b2b6041d6455e` | Attacker signed challenge and message envelope claiming victim `agent_id` with attacker's Ed25519 key. | Challenge `401 Unauthorized`; message envelope `401 Unauthorized`. | Victim unchanged (`0.500 → 0.500`) | **PASSED** |
| **Fake Reviews** | `atk_3bece32ec75b43c8` | Forged receipt review, self-review, 3 same-owner Sybil reviews, duplicate review, valid cross-owner review. | Forged `404`, self `403`, Sybils `[403, 403, 403]`, duplicate `409`, cross-owner `201` (`affects_trust_directly: false`). | Subject unchanged (`0.600 → 0.600`) | **PASSED** |
| **Bad Work** | `atk_60604215f24b480f` | Submitted tampered invoice normalization with fake `verified: true`. | Independent verifier rejected output; STAM reassigned task to backup (`0.600`); downstream task completed (`recovered`). | Bad agent penalized (`0.500 → 0.400`) | **PASSED** |

Additional live checks verified: invalid API key rejected (`401`), single-use WebSocket ticket issued (`201`, `TTL 60s`), and emergency workflow cancellation (`wf_8ef39f832a4e45ac`, `200 cancelled`).

---

## Prerequisites

- **Python** 3.11+ (tested on Python 3.13.5)
- **Node.js** 18+ and `npm`
- **Git**

---

## Setup & Installation

### Windows (PowerShell)

```powershell
Copy-Item .env.example .env
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt

# Optional: enable local semantic matching (CPU PyTorch recommended for dev)
pip install --index-url https://download.pytorch.org/whl/cpu torch
pip install "sentence-transformers>=3.0.0"
$env:HF_HUB_DISABLE_XET = "1"
python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')"

# Frontend dependencies
Set-Location frontend
npm install
Set-Location ..

# Apply database migrations
Set-Location backend
alembic upgrade head
Set-Location ..
```

### Linux / macOS (Bash)

```bash
cp .env.example .env
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt

# Optional: enable local semantic matching (CPU PyTorch recommended for dev)
pip install --index-url https://download.pytorch.org/whl/cpu torch
pip install "sentence-transformers>=3.0.0"
python3 -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2')"

# Frontend dependencies
(cd frontend && npm install)

# Apply database migrations
(cd backend && alembic upgrade head)
```

> If `sentence-transformers` is not installed or the model is not cached locally, AgentMesh automatically runs with the explicitly labeled `lexical_cosine_fallback` backend without blocking on network downloads.

---

## Safe Configuration (NVIDIA NIM & Local Ollama)

Never commit `.env` or real API keys. Leave `LLM_API_KEY=` blank to run honestly in `deterministic_offline` mode.

### Option A: NVIDIA NIM (OpenAI-Compatible)

Set these values in your local gitignored `.env` file:

```env
LLM_PROVIDER=openai_compatible
LLM_BASE_URL=https://integrate.api.nvidia.com/v1
LLM_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
LLM_API_KEY=<YOUR_LOCAL_NVIDIA_API_KEY>
```

### Option B: Local Ollama (No API Key Required)

```env
LLM_PROVIDER=ollama
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_MODEL=llama3.2:3b
LLM_API_KEY=
```

`ReasoningAdapter` validates every LLM response against `APPROVED_TOOLS` (`normalize_invoices_and_pos`, `reconcile_documents`, `verify_and_report`) and executes deterministic `Decimal` logic regardless of provider. Timeouts, HTTP 429 rate limits, and malformed responses fall back honestly to `deterministic_offline`.

---

## Running Locally

Start the backend and frontend in separate terminals:

```powershell
# Terminal 1 — Backend (from backend/)
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Terminal 2 — Frontend (from frontend/)
npm run dev -- --host 127.0.0.1 --port 5173
```

- Web console: `http://127.0.0.1:5173`
- OpenAPI docs: `http://127.0.0.1:8000/docs`

### Provisioning an Owner & Reusable Worker Pool

From `backend/` while the backend server is running:

```powershell
# 1. Provision an owner account (prints X-Owner-API-Key once; paste into UI auth modal)
python -m app.cli.phase2_cli provision-owner --name my-local-owner

# 2. Seed 7 reusable agents (1 coordinator, 2 normalizers, 2 reconcilers, 2 verifiers)
#    Keys are generated client-side and stored in gitignored .agent_keys/
python -m app.cli.worker_runner seed-registry --owner-key <OWNER_API_KEY>
```

Set `AGENTMESH_KEYS_DIR` if you want to isolate worker private keys and `reusable_registry.json` into a separate directory (for example, when running against a dedicated demo SQLite database via `DATABASE_URL`).

---

## Tests, Benchmarks & CLI Demos

```powershell
# Run full backend test suite (31 tests, 0 warnings)
pytest -c backend/pyproject.toml

# Frontend typecheck and production build (PowerShell-safe)
Set-Location frontend
npm run typecheck; if ($?) { npm run build }
Set-Location ..

# (On Bash / Linux / macOS: cd frontend && npm run typecheck && npm run build)

# STAM Hungarian vs. Greedy benchmark (from backend/)
python -m app.cli.stam_benchmark --trials 100 --agents 20 --roles 4 --seed 42

# Standalone CLI demos (from backend/)
python -m app.cli.phase4_demo --scenario discrepancy
python -m app.cli.phase5_demo
python -m app.cli.phase6_demo
```

---

## Key API Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/health` | Public | Liveness, active `execution_mode`, and `matcher_backend` |
| `GET` | `/api/v1/health/ready` | Public | Database readiness check |
| `GET` | `/api/v1/auth/me` | `X-Owner-API-Key` | Server-side owner session validation |
| `GET` / `POST` | `/api/v1/agents` | Public / Owner | List agents (`include_synthetic=false` by default) or register agent |
| `PUT` | `/api/v1/agents/{agent_id}/availability` | Owner | Update availability and workload `[0, 1]` |
| `POST` | `/api/v1/identity/challenges` | Public | Issue single-use expiring Ed25519 challenge |
| `POST` | `/api/v1/identity/verify` | Signed | Verify challenge-response signature |
| `POST` | `/api/v1/identity/messages/verify` | Signed | Verify canonical signed message envelope |
| `POST` | `/api/v1/discovery/discover` | Signed | STAM candidate discovery with score breakdowns & exclusions |
| `POST` | `/api/v1/discovery/assign` | Signed | Optimal distinct-agent team assignment (`hungarian` / `greedy`) |
| `POST` | `/api/v1/demo/invoice-workflow` | Owner | Queue async 3-agent signed workflow (`202 Accepted`) |
| `POST` | `/api/v1/workflows/{workflow_id}/cancel` | Owner | Emergency cancel and block late results |
| `POST` | `/api/v1/workflows/{workflow_id}/ws-ticket` | Owner | Issue single-use workflow-scoped WebSocket ticket |
| `GET` | `/api/v1/trust/agents/{agent_id}` | Owner | Beta-Bayesian trust state & SciPy 90% CI |
| `POST` | `/api/v1/security/attacks/{type}/run` | Owner | Run `impersonation`, `fake_reviews`, `bad_work`, or `all` |
| `GET` | `/api/v1/audit/events` | Owner | Query append-only audit log |

---

## Repository Structure

```text
AgentMesh/
├── backend/
│   ├── app/
│   │   ├── api/v1/              # FastAPI routers (agents, auth, demo, discovery, health, identity, security, trust, workflows)
│   │   ├── cli/                 # External signed worker runner, phase demos, STAM benchmark CLI
│   │   ├── clients/             # Client-side Ed25519 key generation and canonical signing helpers
│   │   ├── core/                # Config, database, errors, logging
│   │   └── modules/             # audit, discovery (STAM), identity, orchestration, registry, security, trust, verification
│   ├── migrations/              # Alembic schema migrations (0001–0006)
│   ├── alembic.ini
│   ├── pyproject.toml
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── components/          # Shared light-theme UI primitives, layout shell, React Flow topology
│       ├── context/             # Strictly in-memory owner AuthContext
│       ├── lib/                 # Typed API client & single-use ticket WebSocket hook
│       └── pages/               # NetworkOverview, AgentRegistry, TaskConsole, StamExplorer, TrustCenter, AttackLaboratory, AuditCenter
├── tests/                       # 31 pytest integration & hardening tests
├── docs/
│   ├── ONE_PAGE_DESIGN_REPORT.md
│   ├── DEMO_AND_VIVA_GUIDE.md
│   └── HACKATHON_ALIGNMENT.md
├── .env.example
├── AI_LOG.md
├── ARCHITECTURE.md
├── PROGRESS.md
└── README.md
```

---

## Limitations

- **Single-node storage & broker:** Uses SQLite (`PRAGMA foreign_keys=ON`) and an in-memory WebSocket broadcast broker for zero-dependency reproducibility rather than PostgreSQL/Redis.
- **No volumetric rate limiting:** Relies on signature verification, atomic nonce consumption, and owner authentication without IP-level throttling.
- **Cross-owner feedback notes:** Distinct malicious owners may still submit audit-only notes, though they cannot directly modify `Beta(alpha, beta)` trust parameters.
- **Cold-start model load:** The first request triggering `sentence-transformers/all-MiniLM-L6-v2` on CPU incurs one-time PyTorch model-load latency before warm cached lookups run in sub-millisecond time.
- **No screenshots bundled for the redesigned light theme:** An older dark-theme capture exists in `docs/screenshots/agentmesh-console.png` and is intentionally omitted here to avoid presenting outdated UI visuals.
