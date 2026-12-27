# Dumroo Hackathon 2026 — Problem 2 Alignment

This document maps **AgentMesh** modules to the Dumroo Hackathon 2026 Problem 2 (*Social Network for AI Agents*) requirements.

| Hackathon Requirement | AgentMesh Module(s) | Phase 1 Status |
| --- | --- | --- |
| 1. Agent profiles (capabilities, owner, permissions) | `registry` (`agents` table) | Baseline ORM model + migration |
| 2. Discovery (autonomous partner selection) | `discovery` | Module contract stub |
| 3. Teamwork (3 agents on 1 real task) | `orchestration`, `verification` | Module contract stubs |
| 4. Trust (reputation score & anti-gaming) | `trust` | Module contract stub |
| 5. Human control (audit visibility + stop anytime) | `audit` (`audit_logs` table), `security` | Baseline ORM model + contract stub |
| Attack 1: Impersonation | `identity`, `security` | Planned (Phase 2–3) |
| Attack 2: Fake reviews (Sybil/extra accounts) | `trust`, `identity`, `security` | Planned (Phase 3) |
| Attack 3: Bad work | `verification`, `trust`, `security` | Planned (Phase 3) |
| Submission docs (design, omissions, AI log) | `ARCHITECTURE.md`, `AI_LOG.md`, `PROGRESS.md` | Initialized |

## Deliberate Omissions in Phase 1

- No distributed message broker, Redis, or PostgreSQL — SQLite keeps setup trivial and reliable for judges.
- No LLM API calls or external credentials required in Phase 1.
- No advanced trust graph math or UI dashboards until core identity and task flows are designed in Phase 2.
