"""Foundation domain modules for AgentMesh.

Modules:
- registry: Agent profiles, capabilities, ownership, and permission scopes
- identity: Cryptographic identity and challenge-response verification
- discovery: Capability- and trust-aware partner discovery
- trust: Reputation scoring and anti-gaming mechanics
- orchestration: Multi-agent task delegation and lifecycle
- verification: Independent output quality and correctness checks
- security: Policy enforcement, human kill-switch, and attack harnesses
- audit: Append-only audit logging for human oversight
"""

FOUNDATION_MODULES: tuple[str, ...] = (
    "registry",
    "identity",
    "discovery",
    "trust",
    "orchestration",
    "verification",
    "security",
    "audit",
)
