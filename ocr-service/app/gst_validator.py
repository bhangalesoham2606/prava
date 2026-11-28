"""Deterministic Indian GST validation engine using exact Decimal / integer paise arithmetic."""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, List, Optional

GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
STRICT_GSTIN_RE = re.compile(r"^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
HSN_SAC_RE = re.compile(r"^\d{4}(\d{2})?(\d{2})?$")

VALID_STATE_CODES = {
    "01", "02", "03", "04", "05", "06", "07", "08", "09", "10",
    "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
    "21", "22", "23", "24", "25", "26", "27", "29", "30", "31",
    "32", "33", "34", "35", "36", "37", "38", "97",
}


def gstin_checksum_valid(gstin: str) -> bool:
    """Verify the 15th check character of an Indian GSTIN using mod-36 weighted algorithm."""
    if not gstin or len(gstin) != 15 or not STRICT_GSTIN_RE.match(gstin):
        return False
    if gstin[:2] not in VALID_STATE_CODES:
        return False
    total = 0
    for idx, ch in enumerate(gstin[:14]):
        code = GSTIN_CHARS.find(ch)
        if code < 0:
            return False
        factor = 1 if idx % 2 == 0 else 2
        digit = factor * code
        digit = (digit // 36) + (digit % 36)
        total += digit
    remainder = total % 36
    check_code = (36 - remainder) % 36
    return GSTIN_CHARS[check_code] == gstin[14]


def to_paise(value: Any) -> Optional[int]:
    """Convert numeric string or number to exact integer paise (no floating point math)."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value * 100
    text = str(value).strip()
    if not text:
        return None
    text = re.sub(r"[₹$€£,\s]", "", text)
    text = re.sub(r"(?i)(rs\.?|inr|/-|only)", "", text).strip()
    if not text:
        return None
    try:
        dec = Decimal(text)
    except InvalidOperation:
        return None
    paise = (dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(paise)


def paise_to_str(paise: Optional[int]) -> Optional[str]:
    if paise is None:
        return None
    sign = "-" if paise < 0 else ""
    abs_val = abs(paise)
    return f"{sign}{abs_val // 100}.{abs_val % 100:02d}"


def normalize_date(raw: Optional[str]) -> Optional[str]:
    """Normalize common Indian invoice date formats to ISO YYYY-MM-DD."""
    if not raw:
        return None
    s = raw.strip()
    for fmt in (
        "%Y-%m-%d",
        "%d-%m-%Y",
        "%d/%m/%Y",
        "%d.%m.%Y",
        "%d-%m-%y",
        "%d/%m/%y",
        "%d %b %Y",
        "%d-%b-%Y",
        "%d %B %Y",
        "%d-%B-%Y",
        "%b %d, %Y",
        "%B %d, %Y",
    ):
        try:
            dt = datetime.strptime(s, fmt)
            if 2000 <= dt.year <= 2099:
                return dt.strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def validate_gst_invoice(extracted: Dict[str, Any]) -> Dict[str, Any]:
    """
    Deterministic validation layer over extracted invoice fields.
    Never mutates extracted financial amounts to force totals to match;
    flags every discrepancy and missing field clearly.
    """
    discrepancies: List[str] = []
    missing_fields: List[str] = []
    checks: List[Dict[str, Any]] = []

    supplier_gstin = (extracted.get("supplier", {}).get("gstin") or "").strip().upper()
    customer_gstin = (extracted.get("customer", {}).get("gstin") or "").strip().upper()
    invoice_number = (extracted.get("invoice", {}).get("number") or "").strip()
    invoice_date = extracted.get("invoice", {}).get("date")
    supplier_name = (extracted.get("supplier", {}).get("name") or "").strip()

    if not supplier_name:
        missing_fields.append("supplier.name")
    if not invoice_number:
        missing_fields.append("invoice.number")
    if not invoice_date:
        missing_fields.append("invoice.date")

    # 1. GSTIN validation
    for label, gstin_val in [("Supplier GSTIN", supplier_gstin), ("Customer GSTIN", customer_gstin)]:
        if not gstin_val:
            if label == "Supplier GSTIN":
                missing_fields.append("supplier.gstin")
            continue
        fmt_ok = bool(STRICT_GSTIN_RE.match(gstin_val))
        chk_ok = gstin_checksum_valid(gstin_val) if fmt_ok else False
        checks.append({
            "key": f"{label.lower().replace(' ', '_')}",
            "label": label,
            "status": "pass" if (fmt_ok and chk_ok) else "fail",
            "value": gstin_val,
        })
        if not fmt_ok:
            discrepancies.append(f"{label} '{gstin_val}' does not match the 15-character Indian GSTIN format.")
        elif not chk_ok:
            discrepancies.append(f"{label} '{gstin_val}' failed mod-36 check-digit verification.")

    # 2. Tax amounts in integer paise
    tax = extracted.get("tax", {})
    taxable_paise = to_paise(tax.get("taxable_amount"))
    cgst_paise = to_paise(tax.get("cgst")) or 0
    sgst_paise = to_paise(tax.get("sgst")) or 0
    igst_paise = to_paise(tax.get("igst")) or 0
    cess_paise = to_paise(tax.get("cess")) or 0
    reported_total_tax_paise = to_paise(tax.get("total_tax"))
    grand_total_paise = to_paise(tax.get("grand_total"))

    if taxable_paise is None:
        missing_fields.append("tax.taxable_amount")
    if grand_total_paise is None:
        missing_fields.append("tax.grand_total")

    computed_total_tax_paise = cgst_paise + sgst_paise + igst_paise + cess_paise

    # 3. CGST / SGST vs IGST consistency
    if (cgst_paise > 0 or sgst_paise > 0) and igst_paise > 0:
        discrepancies.append("Both CGST/SGST and IGST are non-zero on the same invoice; verify tax classification.")
        checks.append({"key": "tax_regime", "label": "CGST/SGST vs IGST exclusivity", "status": "fail"})
    elif cgst_paise != sgst_paise:
        discrepancies.append(
            f"CGST (₹{paise_to_str(cgst_paise)}) and SGST (₹{paise_to_str(sgst_paise)}) are unequal."
        )
        checks.append({"key": "cgst_sgst_symmetry", "label": "CGST/SGST symmetry", "status": "fail"})
    else:
        checks.append({"key": "tax_regime", "label": "Tax regime consistency", "status": "pass"})

    # 4. Total tax check
    if reported_total_tax_paise is not None:
        diff = abs(reported_total_tax_paise - computed_total_tax_paise)
        status = "pass" if diff <= 2 else "fail"
        checks.append({
            "key": "total_tax",
            "label": "Total tax sum",
            "status": status,
            "expected_paise": computed_total_tax_paise,
            "actual_paise": reported_total_tax_paise,
        })
        if status == "fail":
            discrepancies.append(
                f"Total tax mismatch: reported ₹{paise_to_str(reported_total_tax_paise)} vs sum of tax components ₹{paise_to_str(computed_total_tax_paise)}."
            )

    # 5. Grand total check (taxable + tax == grand_total within ₹1.00 rounding tolerance)
    if taxable_paise is not None and grand_total_paise is not None:
        expected_grand_paise = taxable_paise + computed_total_tax_paise
        diff = abs(grand_total_paise - expected_grand_paise)
        status = "pass" if diff <= 100 else "fail"
        checks.append({
            "key": "grand_total",
            "label": "Taxable + Tax = Grand Total",
            "status": status,
            "expected_paise": expected_grand_paise,
            "actual_paise": grand_total_paise,
        })
        if status == "fail":
            discrepancies.append(
                f"Grand total mismatch: taxable ₹{paise_to_str(taxable_paise)} + tax ₹{paise_to_str(computed_total_tax_paise)} = ₹{paise_to_str(expected_grand_paise)}, but document states ₹{paise_to_str(grand_total_paise)}."
            )

    # 6. Line item HSN/SAC validation
    items = extracted.get("line_items") or []
    for idx, item in enumerate(items):
        hsn = str(item.get("hsn_sac") or "").strip()
        if hsn and not HSN_SAC_RE.match(hsn):
            discrepancies.append(f"Line item {idx + 1} has invalid HSN/SAC code '{hsn}' (expected 4, 6, or 8 digits).")

    status = "insufficient_data" if grand_total_paise is None else ("discrepancies" if discrepancies else "balanced")
    return {
        "status": status,
        "checks": checks,
        "discrepancies": discrepancies,
        "missing_fields": missing_fields,
        "computed_paise": {
            "taxable_amount": taxable_paise,
            "cgst": cgst_paise,
            "sgst": sgst_paise,
            "igst": igst_paise,
            "cess": cess_paise,
            "total_tax": computed_total_tax_paise,
            "grand_total": grand_total_paise,
        },
    }
