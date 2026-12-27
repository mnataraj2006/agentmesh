"""CLI for provisioning owners, registering 3 demo agents, and testing impersonation.

Usage (run from backend/ directory with venv activated):
  python -m app.cli.phase2_cli provision-owner --name demo-operator
  python -m app.cli.phase2_cli register-demo-agents --owner-key <API_KEY>
  python -m app.cli.phase2_cli demo-impersonation --agent-id <AGENT_ID>
"""

import argparse
import json
import sys
from pathlib import Path

import httpx

from app.clients.agent_client import AgentKeypair
from app.core.database import SessionLocal
from app.core.errors import ConflictError
from app.modules.security.owners import provision_owner

DEFAULT_API_URL = "http://127.0.0.1:8000"
DEFAULT_KEYS_DIR = Path(__file__).resolve().parents[3] / ".agent_keys"

DEMO_AGENTS = (
    {
        "name": "research-agent-alpha",
        "role": "Researcher",
        "capabilities": ["web_research", "summarization", "citation_check"],
        "permissions": ["agent.ping", "task.request", "task.accept", "task.submit"],
    },
    {
        "name": "analyst-agent-beta",
        "role": "Analyst",
        "capabilities": ["data_analysis", "fact_verification"],
        "permissions": ["agent.ping", "task.accept", "task.submit", "task.verify"],
    },
    {
        "name": "reviewer-agent-gamma",
        "role": "Reviewer",
        "capabilities": ["quality_review", "policy_audit"],
        "permissions": ["agent.ping", "task.verify", "review.submit"],
    },
)


def cmd_provision_owner(args: argparse.Namespace) -> int:
    db = SessionLocal()
    try:
        owner, raw_key = provision_owner(db, name=args.name)
        print(
            json.dumps(
                {
                    "owner_id": owner.id,
                    "name": owner.name,
                    "api_key": raw_key,
                    "note": "Store this API key safely; only its PBKDF2 hash is persisted.",
                },
                indent=2,
            )
        )
        return 0
    except ConflictError as exc:
        print(json.dumps({"error": exc.message}), file=sys.stderr)
        return 1
    finally:
        db.close()


def cmd_register_demo_agents(args: argparse.Namespace) -> int:
    keys_dir = Path(args.keys_dir)
    results: list[dict[str, object]] = []
    headers = {"X-Owner-API-Key": args.owner_key}

    with httpx.Client(base_url=args.api_url, timeout=10.0, trust_env=False) as client:
        for spec in DEMO_AGENTS:
            keypair = AgentKeypair.generate()
            payload = {
                **spec,
                "public_key_pem": keypair.public_key_pem,
            }
            resp = client.post("/api/v1/agents", json=payload, headers=headers)
            if resp.status_code != 201:
                try:
                    err_body = resp.json()
                except ValueError:
                    err_body = resp.text
                print(
                    json.dumps(
                        {"failed_agent": spec["name"], "status": resp.status_code, "body": err_body},
                        indent=2,
                    ),
                    file=sys.stderr,
                )
                return 1

            agent_data = resp.json()
            key_path = keys_dir / f"{agent_data['id']}.pem"
            keypair.save_private_key(key_path)

            # Prove key possession via challenge-response immediately after registration.
            chl_resp = client.post("/api/v1/identity/challenges", json={"agent_id": agent_data["id"]})
            chl_resp.raise_for_status()
            chl = chl_resp.json()
            sig = keypair.sign_canonical_dict(chl["canonical_payload"])
            ver_resp = client.post(
                "/api/v1/identity/verify",
                json={
                    "agent_id": agent_data["id"],
                    "challenge_id": chl["challenge_id"],
                    "signature": sig,
                },
            )
            ver_resp.raise_for_status()

            results.append(
                {
                    "agent_id": agent_data["id"],
                    "name": agent_data["name"],
                    "role": agent_data["role"],
                    "owner_id": agent_data["owner_id"],
                    "key_fingerprint": agent_data["key_fingerprint"],
                    "private_key_file": str(key_path),
                    "challenge_verified": ver_resp.json()["verified"],
                }
            )

    print(json.dumps({"registered_agents": results}, indent=2))
    return 0


def cmd_demo_impersonation(args: argparse.Namespace) -> int:
    attacker_keypair = AgentKeypair.generate()

    with httpx.Client(base_url=args.api_url, timeout=10.0, trust_env=False) as client:
        # 1. Attacker requests a real challenge claiming to be the target legitimate agent.
        chl_resp = client.post("/api/v1/identity/challenges", json={"agent_id": args.agent_id})
        if chl_resp.status_code != 201:
            print(json.dumps({"error": chl_resp.json()}, indent=2), file=sys.stderr)
            return 1
        chl = chl_resp.json()

        # 2. Attacker signs with its own unauthorized Ed25519 private key.
        forged_sig = attacker_keypair.sign_canonical_dict(chl["canonical_payload"])
        ver_resp = client.post(
            "/api/v1/identity/verify",
            json={
                "agent_id": args.agent_id,
                "challenge_id": chl["challenge_id"],
                "signature": forged_sig,
            },
        )

        # 3. Also attempt a forged signed message envelope.
        forged_env = attacker_keypair.build_signed_envelope(
            sender_id=args.agent_id,
            action="agent.ping",
            task_ref="impersonation-demo",
            payload={"claimed_sender": args.agent_id},
        )
        msg_resp = client.post("/api/v1/identity/messages/verify", json=forged_env)

    print(
        json.dumps(
            {
                "target_agent_id": args.agent_id,
                "challenge_impersonation": {
                    "http_status": ver_resp.status_code,
                    "blocked": ver_resp.status_code == 401,
                    "response": ver_resp.json(),
                },
                "message_impersonation": {
                    "http_status": msg_resp.status_code,
                    "blocked": msg_resp.status_code == 401,
                    "response": msg_resp.json(),
                },
            },
            indent=2,
        )
    )
    return 0 if (ver_resp.status_code == 401 and msg_resp.status_code == 401) else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="AgentMesh Phase 2 CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_owner = sub.add_parser("provision-owner", help="Create an operator-provisioned test owner")
    p_owner.add_argument("--name", required=True, help="Unique owner display name")
    p_owner.set_defaults(func=cmd_provision_owner)

    p_reg = sub.add_parser("register-demo-agents", help="Register 3 legitimate test agents")
    p_reg.add_argument("--owner-key", required=True, help="X-Owner-API-Key for authenticated owner")
    p_reg.add_argument("--api-url", default=DEFAULT_API_URL)
    p_reg.add_argument("--keys-dir", default=str(DEFAULT_KEYS_DIR))
    p_reg.set_defaults(func=cmd_register_demo_agents)

    p_imp = sub.add_parser("demo-impersonation", help="Demonstrate impersonation attack rejection")
    p_imp.add_argument("--agent-id", required=True, help="Target legitimate agent ID")
    p_imp.add_argument("--api-url", default=DEFAULT_API_URL)
    p_imp.set_defaults(func=cmd_demo_impersonation)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
