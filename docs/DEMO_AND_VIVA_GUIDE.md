# AgentMesh — 3-Minute Live Demo Script & 15-Minute Viva Guide

## 3-Minute Live Demo Script

1. **0:00–0:30 · Problem & Control Plane (`/`)**
   - Show **Network Overview** (`http://127.0.0.1:5173`): live `API ONLINE | DB: connected`, React Flow owner-to-agent topology, and `Mode: deterministic_offline`.
   - Click **Connect Owner Key** — explain it stays strictly in React memory (`X-Owner-API-Key`).
2. **0:30–1:10 · Agent Profiles & Cryptographic Identity (`/agents`)**
   - Show the reusable pool (`mesh-coordinator`, `norm-worker-a/b`, `recon-worker-a/b`, `verify-worker-a/b`) with capabilities, permissions, workload bars, and Ed25519 public-key fingerprints.
   - Emphasize: *private keys live strictly client-side in `.agent_keys/`; the server rejects any PEM with `PRIVATE KEY`.*
3. **1:10–1:55 · Autonomous 3-Agent Teamwork (`/tasks`)**
   - Click **Run Discrepancy Scenario** (`202 Accepted` spawning external signed worker subprocess `worker_runner.py`).
   - Show STAM auto-discovering 3 distinct workers, live DAG wave statuses, single-use WS ticket indicator (`WS live`), and exact `Decimal` invoice results (`matched`, `discrepancy`, `missing_po`, `net_variance: 48.60`).
   - Briefly highlight **Emergency Cancel** (stops scheduling and rejects late results with `409`).
4. **1:55–2:30 · Three Attacks & Self-Healing (`/attacks`)**
   - Click **Run All 3 Attacks** (or run `python -m app.cli.phase6_demo`).
   - Walk through:
     - **Impersonation:** `401` on challenge + envelope; victim trust untouched.
     - **Fake Reviews:** forged receipt `404`, self `403`, 3 Sybils `403`, duplicate `409`; zero trust inflation.
     - **Bad Work:** tampered `computed_total="0.00"` with fake `verified: true` caught → bad agent `0.500 → 0.400` → STAM reassigns to backup → workflow recovers to `completed`.
5. **2:30–3:00 · Trust, STAM Benchmark & Audit (`/trust`, `/stam`, `/audit`)**
   - Show `Beta(α, β)` progression & SHA-256 `TaskOutcomeReceipt` in **Trust Center**, Hungarian vs Greedy chart in **STAM Explorer** (`16/100` wins, `0` losses), and filterable events in **Audit Center**.

---

## 15-Minute Technical Viva Preparation (Likely Judge Questions)

### 1. Cryptography & Identity (`Ed25519`)
- **Q: How do you stop an attacker from replaying a valid signed message?**
  - Every envelope carries a `timestamp` (checked against `MESSAGE_MAX_AGE_SECONDS=300` and future skew `30s`) and a unique `nonce` consumed atomically via a `UNIQUE(sender_id, nonce)` insert in `consumed_nonces`. Challenge-response uses a conditional SQL `UPDATE ... WHERE consumed_at IS NULL AND expires_at > :now` checking `rowcount == 1`.
- **Q: Why Ed25519 and client-side keys?**
  - Fast, small deterministic signatures immune to ECDSA nonce-reuse attacks. Private keys stay in `.agent_keys/` on the worker side; the API server only stores public PEMs and rejects `PRIVATE KEY` markers.

### 2. STAM (Discovery & Hungarian Assignment)
- **Q: Why Hungarian (`scipy.optimize.linear_sum_assignment`) instead of Greedy?**
  - Greedy assigns roles sequentially and can assign a generalist to an easy role, leaving a specialist role infeasible or suboptimal. Hungarian optimizes global suitability across all distinct `(role, agent)` pairs simultaneously — winning **16/100** trials and losing **0/100** on our seeded benchmark.
- **Q: How do you handle cold-start or missing `sentence-transformers`?**
  - `CapabilityMatcher` uses `local_files_only=True` so it never blocks on remote downloads. When unavailable, it explicitly labels `lexical_cosine_fallback` (`lexical-tf-cosine-v1`) on every response and benchmark.

### 3. Bayesian Trust & Anti-Cheating
- **Q: Why `Beta(2, 2)` instead of a raw average?**
  - A raw average gives `1.0` after 1 success and `0.0` after 1 failure. `Beta(2, 2)` provides smooth shrinkage (`mean = 0.500` cold start) and SciPy-computed 90% credible intervals that tighten as evidence grows.
- **Q: Why is it hard to cheat with fake reviews?**
  - Four layers: (1) valid receipt required (`404`), (2) self-review blocked (`403`), (3) same-owner Sybil reviews blocked (`403`), (4) duplicate `(receipt_id, reviewer)` blocked (`409`) — **plus** peer feedback *never* directly modifies `alpha`/`beta`. Only independently verified task outcomes do.
- **Q: What about infrastructure failures?**
  - Timeouts and cancellations emit `infra_failure` receipts that increment `infra_failures` for observability without touching `alpha` or `beta`.

### 4. DAG Execution, Verification & Self-Healing
- **Q: How do you prevent cycles and float rounding bugs?**
  - Kahn's topological sort rejects cycles (`dag_cycle_detected`) before persisting workflows. All money calculations use Python `decimal.Decimal` (`ROUND_HALF_UP`), never `float`.
- **Q: What prevents a slow failed worker from overwriting the backup worker's result?**
  - Every retry increments `task.attempt`. Result submissions carry `attempt` and are constrained by `UNIQUE(task_id, attempt)` in `task_results`. Late submissions for old attempts are rejected with `409 Conflict` (`task.stale_result_rejected`), and workload is released **exactly once**.
- **Q: What if the live call asks us to make a small live change?**
  - Easy spots to tweak cleanly: scoring weights in `backend/app/core/config.py`, `PRIOR_ALPHA`/`PRIOR_BETA` in `trust/service.py`, `max_attempts` default in `orchestration/models.py`, or adding a new attack check in `security/lab.py`.
