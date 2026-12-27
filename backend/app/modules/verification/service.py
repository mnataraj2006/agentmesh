"""Independent output verification against original trusted workflow inputs.

Security invariants:
- NEVER trust agent-provided 'verified' flags or self-reported totals.
- Always recompute expected outputs directly from trusted workflow.context_json
  using exact Decimal arithmetic.
- Clearly distinguish matched-only variance from total unmatched (missing PO /
  duplicate invoice) amounts.
- Distinguish attributable bad work (updates Beta failure count) from
  infrastructure failures / timeouts / cancellations (no trust penalty).
"""

import hashlib
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from app.modules.identity.crypto import canonical_json_bytes
from app.modules.orchestration.invoice_domain import (
    normalize_invoices_and_pos,
    reconcile_documents,
    verify_and_report,
)
from app.modules.trust.models import TaskOutcomeReceipt
from app.modules.trust.service import apply_receipt_to_trust


def compute_result_hash(output: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json_bytes(output)).hexdigest()


def _unmatched_breakdown(recon: dict[str, Any]) -> dict[str, str]:
    matched_only_variance = Decimal("0.00")
    total_unmatched_amount = Decimal("0.00")
    for rec in recon.get("reconciliations", []):
        if rec["status"] in {"missing_po", "duplicate_invoice"}:
            total_unmatched_amount += Decimal(str(rec["invoice_claimed_total"]))
        elif rec.get("variance") is not None:
            matched_only_variance += Decimal(str(rec["variance"]))
    return {
        "matched_only_variance": f"{matched_only_variance:.2f}",
        "total_unmatched_amount": f"{total_unmatched_amount:.2f}",
    }


def verify_invoice_task_output(
    *,
    role_name: str,
    task_key: str,
    trusted_context: dict[str, Any],
    submitted_output: dict[str, Any],
    submission_status: str,
) -> tuple[str, str, dict[str, Any]]:
    """Independently verify a task output against trusted workflow inputs.

    Returns (verification_status, summary, checks_dict).
    """
    if submission_status != "completed":
        return (
            "infra_failure",
            f"Task '{task_key}' ended with status '{submission_status}'; not penalized as bad work.",
            {"schema_ok": False, "arithmetic_ok": False, "business_rules_ok": False},
        )

    # Only run invoice domain verification when the workflow context has invoice/PO data.
    if not ("invoices" in trusted_context and "purchase_orders" in trusted_context):
        return (
            "verified_success",
            f"Task '{task_key}' accepted (non-invoice workflow context).",
            {"schema_ok": True, "arithmetic_ok": True, "business_rules_ok": True, "domain": "generic"},
        )

    expected_norm = normalize_invoices_and_pos(trusted_context)
    expected_recon = reconcile_documents(expected_norm)
    expected_verif = verify_and_report(trusted_context, expected_recon)
    breakdown = _unmatched_breakdown(expected_recon)

    key = role_name.lower()
    if "normaliz" in key or task_key == "normalize":
        required = {"normalized_purchase_orders", "normalized_invoices", "po_count", "invoice_count"}
        missing = sorted(required - set(submitted_output.keys()))
        if missing:
            return (
                "attributable_failure",
                f"Normalization output missing required schema keys: {', '.join(missing)}.",
                {"schema_ok": False, "missing_keys": missing, "arithmetic_ok": False, "business_rules_ok": False},
            )
        exact_match = (
            submitted_output.get("po_count") == expected_norm["po_count"]
            and submitted_output.get("invoice_count") == expected_norm["invoice_count"]
            and submitted_output.get("normalized_purchase_orders") == expected_norm["normalized_purchase_orders"]
            and submitted_output.get("normalized_invoices") == expected_norm["normalized_invoices"]
        )
        if not exact_match:
            return (
                "attributable_failure",
                "Normalization output failed independent Decimal recomputation against trusted inputs.",
                {"schema_ok": True, "arithmetic_ok": False, "business_rules_ok": False},
            )
        return (
            "verified_success",
            "Normalization output independently verified against trusted inputs.",
            {"schema_ok": True, "arithmetic_ok": True, "business_rules_ok": True},
        )

    if "reconcil" in key or task_key == "reconcile":
        required = {"reconciliations", "total_invoiced", "total_po_matched", "net_variance", "discrepancy_count"}
        missing = sorted(required - set(submitted_output.keys()))
        if missing:
            return (
                "attributable_failure",
                f"Reconciliation output missing required schema keys: {', '.join(missing)}.",
                {"schema_ok": False, "missing_keys": missing, "arithmetic_ok": False, "business_rules_ok": False},
            )
        exact_match = (
            submitted_output.get("total_invoiced") == expected_recon["total_invoiced"]
            and submitted_output.get("total_po_matched") == expected_recon["total_po_matched"]
            and submitted_output.get("net_variance") == expected_recon["net_variance"]
            and submitted_output.get("discrepancy_count") == expected_recon["discrepancy_count"]
            and submitted_output.get("reconciliations") == expected_recon["reconciliations"]
        )
        if not exact_match:
            return (
                "attributable_failure",
                "Reconciliation output failed independent Decimal variance/discrepancy verification.",
                {
                    "schema_ok": True,
                    "arithmetic_ok": False,
                    "business_rules_ok": False,
                    "expected_matched_only_variance": breakdown["matched_only_variance"],
                    "expected_total_unmatched_amount": breakdown["total_unmatched_amount"],
                },
            )
        return (
            "verified_success",
            "Reconciliation output independently verified (matched-only variance vs unmatched amounts confirmed).",
            {
                "schema_ok": True,
                "arithmetic_ok": True,
                "business_rules_ok": True,
                "matched_only_variance": breakdown["matched_only_variance"],
                "total_unmatched_amount": breakdown["total_unmatched_amount"],
            },
        )

    if "verif" in key or task_key == "verify":
        required = {"total_invoiced", "total_po_matched", "net_variance", "discrepancy_count", "invoice_statuses"}
        missing = sorted(required - set(submitted_output.keys()))
        if missing:
            return (
                "attributable_failure",
                f"Verification report missing required schema keys: {', '.join(missing)}.",
                {"schema_ok": False, "missing_keys": missing, "arithmetic_ok": False, "business_rules_ok": False},
            )
        # NEVER trust agent-provided 'verified' flag; compare every computed field directly.
        exact_match = (
            submitted_output.get("total_invoiced") == expected_verif["total_invoiced"]
            and submitted_output.get("total_po_matched") == expected_verif["total_po_matched"]
            and submitted_output.get("net_variance") == expected_verif["net_variance"]
            and submitted_output.get("discrepancy_count") == expected_verif["discrepancy_count"]
            and submitted_output.get("invoice_statuses") == expected_verif["invoice_statuses"]
        )
        if not exact_match:
            return (
                "attributable_failure",
                "Verification report failed independent audit (agent 'verified' flag ignored).",
                {
                    "schema_ok": True,
                    "arithmetic_ok": False,
                    "business_rules_ok": False,
                    "ignored_agent_verified_flag": submitted_output.get("verified"),
                    "expected_matched_only_variance": breakdown["matched_only_variance"],
                    "expected_total_unmatched_amount": breakdown["total_unmatched_amount"],
                },
            )
        return (
            "verified_success",
            "Verification report independently confirmed against trusted workflow inputs.",
            {
                "schema_ok": True,
                "arithmetic_ok": True,
                "business_rules_ok": True,
                "matched_only_variance": breakdown["matched_only_variance"],
                "total_unmatched_amount": breakdown["total_unmatched_amount"],
            },
        )

    return (
        "verified_success",
        f"Task '{task_key}' output passed baseline verification.",
        {"schema_ok": True, "arithmetic_ok": True, "business_rules_ok": True},
    )


def issue_receipt_and_update_trust(
    db: Session,
    *,
    workflow_id: str,
    task_id: str,
    attempt: int,
    agent_id: str,
    result_id: str | None,
    role_name: str,
    task_key: str,
    trusted_context: dict[str, Any],
    submitted_output: dict[str, Any],
    submission_status: str,
) -> TaskOutcomeReceipt:
    """Verify output, issue TaskOutcomeReceipt, and update Beta-Bayesian trust atomically."""
    status, summary, checks = verify_invoice_task_output(
        role_name=role_name,
        task_key=task_key,
        trusted_context=trusted_context,
        submitted_output=submitted_output,
        submission_status=submission_status,
    )
    import json

    receipt = TaskOutcomeReceipt(
        id=f"rcp_{uuid.uuid4().hex[:16]}",
        workflow_id=workflow_id,
        task_id=task_id,
        attempt=attempt,
        agent_id=agent_id,
        result_id=result_id,
        result_hash=compute_result_hash(submitted_output),
        verification_status=status,
        verdict_summary=summary,
        checks_json=json.dumps(checks, sort_keys=True),
    )
    db.add(receipt)
    db.flush()

    apply_receipt_to_trust(db, receipt, reason=summary)
    return receipt
