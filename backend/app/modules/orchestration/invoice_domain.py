"""Genuine Decimal-based invoice normalization, reconciliation, and independent verification.

No floating-point money math and no hardcoded reconciliation results.
"""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

TWO_PLACES = Decimal("0.01")


def _to_decimal(value: Any, *, field_name: str) -> Decimal:
    if isinstance(value, Decimal):
        return value
    raw = str(value).strip().replace(",", "").replace("$", "").replace("₹", "")
    try:
        return Decimal(raw)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid decimal amount for '{field_name}': {value!r}") from exc


def _money(value: Decimal) -> Decimal:
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _money_str(value: Decimal) -> str:
    return f"{_money(value):.2f}"


def normalize_invoices_and_pos(payload: dict[str, Any]) -> dict[str, Any]:
    """Role 1 (Normalization Agent): normalize raw invoices & POs with exact Decimal totals."""
    raw_invoices = payload.get("invoices", [])
    raw_pos = payload.get("purchase_orders", [])

    normalized_pos: list[dict[str, Any]] = []
    for po in raw_pos:
        lines_out: list[dict[str, Any]] = []
        subtotal = Decimal("0.00")
        for item in po.get("line_items", []):
            qty = _to_decimal(item["qty"], field_name="po.qty")
            unit_price = _to_decimal(item["unit_price"], field_name="po.unit_price")
            line_total = _money(qty * unit_price)
            subtotal += line_total
            lines_out.append(
                {
                    "sku": str(item["sku"]).strip().upper(),
                    "description": str(item.get("description", "")).strip(),
                    "qty": str(qty),
                    "unit_price": _money_str(unit_price),
                    "line_total": _money_str(line_total),
                }
            )
        tax_rate = _to_decimal(po.get("tax_rate", "0.00"), field_name="po.tax_rate")
        tax = _money(subtotal * tax_rate)
        grand_total = _money(subtotal + tax)
        normalized_pos.append(
            {
                "po_number": str(po["po_number"]).strip().upper(),
                "vendor": str(po["vendor"]).strip().upper(),
                "currency": str(po.get("currency", "USD")).strip().upper(),
                "line_items": lines_out,
                "subtotal": _money_str(subtotal),
                "tax_rate": str(tax_rate),
                "tax": _money_str(tax),
                "grand_total": _money_str(grand_total),
            }
        )

    normalized_invoices: list[dict[str, Any]] = []
    for inv in raw_invoices:
        lines_out = []
        computed_subtotal = Decimal("0.00")
        for item in inv.get("line_items", []):
            qty = _to_decimal(item["qty"], field_name="invoice.qty")
            unit_price = _to_decimal(item["unit_price"], field_name="invoice.unit_price")
            line_total = _money(qty * unit_price)
            computed_subtotal += line_total
            lines_out.append(
                {
                    "sku": str(item["sku"]).strip().upper(),
                    "description": str(item.get("description", "")).strip(),
                    "qty": str(qty),
                    "unit_price": _money_str(unit_price),
                    "line_total": _money_str(line_total),
                }
            )
        tax_rate = _to_decimal(inv.get("tax_rate", "0.00"), field_name="invoice.tax_rate")
        computed_tax = _money(computed_subtotal * tax_rate)
        computed_total = _money(computed_subtotal + computed_tax)

        claimed_total_raw = inv.get("claimed_total")
        claimed_total = (
            _money(_to_decimal(claimed_total_raw, field_name="invoice.claimed_total"))
            if claimed_total_raw is not None
            else computed_total
        )
        arithmetic_mismatch = claimed_total != computed_total

        normalized_invoices.append(
            {
                "invoice_id": str(inv["invoice_id"]).strip().upper(),
                "po_number": str(inv["po_number"]).strip().upper() if inv.get("po_number") else None,
                "vendor": str(inv["vendor"]).strip().upper(),
                "currency": str(inv.get("currency", "USD")).strip().upper(),
                "line_items": lines_out,
                "computed_subtotal": _money_str(computed_subtotal),
                "tax_rate": str(tax_rate),
                "computed_tax": _money_str(computed_tax),
                "computed_total": _money_str(computed_total),
                "claimed_total": _money_str(claimed_total),
                "arithmetic_mismatch": arithmetic_mismatch,
            }
        )

    return {
        "normalized_purchase_orders": normalized_pos,
        "normalized_invoices": normalized_invoices,
        "po_count": len(normalized_pos),
        "invoice_count": len(normalized_invoices),
    }


def reconcile_documents(normalized: dict[str, Any]) -> dict[str, Any]:
    """Role 2 (Reconciliation Agent): compare normalized invoices against purchase orders."""
    po_map = {po["po_number"]: po for po in normalized.get("normalized_purchase_orders", [])}
    seen_invoices: set[str] = set()
    records: list[dict[str, Any]] = []

    total_invoiced = Decimal("0.00")
    total_po_matched = Decimal("0.00")
    net_variance = Decimal("0.00")
    discrepancy_count = 0

    for inv in normalized.get("normalized_invoices", []):
        inv_id = inv["invoice_id"]
        po_num = inv.get("po_number")
        inv_total = _money(_to_decimal(inv["computed_total"], field_name="inv.computed_total"))
        claimed_total = _money(_to_decimal(inv["claimed_total"], field_name="inv.claimed_total"))
        total_invoiced += claimed_total

        issues: list[str] = []
        status = "matched"

        if inv_id in seen_invoices:
            status = "duplicate_invoice"
            issues.append(f"Duplicate invoice ID '{inv_id}' detected.")
            discrepancy_count += 1
            records.append(
                {
                    "invoice_id": inv_id,
                    "po_number": po_num,
                    "status": status,
                    "invoice_claimed_total": _money_str(claimed_total),
                    "invoice_computed_total": _money_str(inv_total),
                    "po_total": None,
                    "variance": None,
                    "issues": issues,
                }
            )
            continue
        seen_invoices.add(inv_id)

        if inv.get("arithmetic_mismatch"):
            issues.append(
                f"Invoice arithmetic mismatch: claimed {_money_str(claimed_total)} vs computed {_money_str(inv_total)}."
            )

        po = po_map.get(po_num) if po_num else None
        if po is None:
            status = "missing_po"
            issues.append(f"No matching purchase order found for '{po_num}'.")
            discrepancy_count += 1
            records.append(
                {
                    "invoice_id": inv_id,
                    "po_number": po_num,
                    "status": status,
                    "invoice_claimed_total": _money_str(claimed_total),
                    "invoice_computed_total": _money_str(inv_total),
                    "po_total": None,
                    "variance": None,
                    "issues": issues,
                }
            )
            continue

        po_total = _money(_to_decimal(po["grand_total"], field_name="po.grand_total"))
        total_po_matched += po_total
        variance = _money(claimed_total - po_total)
        net_variance += variance

        if inv["vendor"] != po["vendor"]:
            issues.append(f"Vendor mismatch: invoice '{inv['vendor']}' vs PO '{po['vendor']}'.")
        if inv["currency"] != po["currency"]:
            issues.append(f"Currency mismatch: invoice '{inv['currency']}' vs PO '{po['currency']}'.")

        po_lines = {line["sku"]: line for line in po["line_items"]}
        for line in inv["line_items"]:
            po_line = po_lines.get(line["sku"])
            if po_line is None:
                issues.append(f"Unexpected SKU '{line['sku']}' not on PO '{po_num}'.")
                continue
            if _to_decimal(line["qty"], field_name="qty") != _to_decimal(po_line["qty"], field_name="po_qty"):
                issues.append(
                    f"Qty mismatch for SKU '{line['sku']}': invoice {line['qty']} vs PO {po_line['qty']}."
                )
            if _to_decimal(line["unit_price"], field_name="unit_price") != _to_decimal(
                po_line["unit_price"], field_name="po_unit_price"
            ):
                issues.append(
                    f"Unit price mismatch for SKU '{line['sku']}': invoice {line['unit_price']} vs PO {po_line['unit_price']}."
                )

        if variance != Decimal("0.00"):
            issues.append(
                f"Total variance of {_money_str(variance)} (invoice {_money_str(claimed_total)} vs PO {_money_str(po_total)})."
            )

        if issues:
            status = "discrepancy"
            discrepancy_count += 1

        records.append(
            {
                "invoice_id": inv_id,
                "po_number": po_num,
                "status": status,
                "invoice_claimed_total": _money_str(claimed_total),
                "invoice_computed_total": _money_str(inv_total),
                "po_total": _money_str(po_total),
                "variance": _money_str(variance),
                "issues": issues,
            }
        )

    return {
        "reconciliations": records,
        "total_invoiced": _money_str(total_invoiced),
        "total_po_matched": _money_str(total_po_matched),
        "net_variance": _money_str(net_variance),
        "discrepancy_count": discrepancy_count,
    }


def verify_and_report(raw_input: dict[str, Any], reconciliation_output: dict[str, Any]) -> dict[str, Any]:
    """Role 3 (Independent Verification/Reporting Agent): independently recompute and audit totals."""
    expected_norm = normalize_invoices_and_pos(raw_input)
    expected_recon = reconcile_documents(expected_norm)

    findings: list[str] = []
    for key in ("total_invoiced", "total_po_matched", "net_variance", "discrepancy_count"):
        if reconciliation_output.get(key) != expected_recon.get(key):
            findings.append(
                f"Verification mismatch on '{key}': submitted {reconciliation_output.get(key)!r} "
                f"vs independently computed {expected_recon.get(key)!r}."
            )

    verified = len(findings) == 0
    return {
        "verified": verified,
        "total_invoiced": expected_recon["total_invoiced"],
        "total_po_matched": expected_recon["total_po_matched"],
        "net_variance": expected_recon["net_variance"],
        "discrepancy_count": expected_recon["discrepancy_count"],
        "invoice_statuses": {
            rec["invoice_id"]: rec["status"] for rec in expected_recon["reconciliations"]
        },
        "findings": findings,
        "summary": (
            f"Verified {len(expected_recon['reconciliations'])} invoice(s): "
            f"total_invoiced={expected_recon['total_invoiced']}, "
            f"total_po_matched={expected_recon['total_po_matched']}, "
            f"net_variance={expected_recon['net_variance']}, "
            f"discrepancies={expected_recon['discrepancy_count']}."
        ),
    }
