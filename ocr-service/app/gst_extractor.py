"""Structured Indian GST invoice field extraction with confidence scoring."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from .gst_validator import (
    STRICT_GSTIN_RE,
    gstin_checksum_valid,
    normalize_date,
    paise_to_str,
    to_paise,
    validate_gst_invoice,
)

GSTIN_CANDIDATE_RE = re.compile(r"\b[0-3][0-9][A-Z0-9]{13}\b")
HSN_RE = re.compile(r"\b(\d{4}(?:\d{2})?(?:\d{2})?)\b")

STATE_BY_CODE = {
    "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab",
    "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana",
    "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
    "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh",
    "13": "Nagaland", "14": "Manipur", "15": "Mizoram",
    "16": "Tripura", "17": "Meghalaya", "18": "Assam",
    "19": "West Bengal", "20": "Jharkhand", "21": "Odisha",
    "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
    "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra",
    "29": "Karnataka", "30": "Goa", "32": "Kerala",
    "33": "Tamil Nadu", "36": "Telangana", "37": "Andhra Pradesh",
}


def repair_gstin_ocr_noise(candidate: str) -> str:
    """Recover common OCR character substitutions (0/O, 1/I, 2/Z, 5/S, 8/B) in 15-char GSTINs."""
    clean = re.sub(r"[^A-Z0-9]", "", candidate.upper())
    if STRICT_GSTIN_RE.match(clean):
        return clean
    if len(clean) == 15 and re.match(r"^[0-3][0-9]", clean):
        chars = list(clean)
        if chars[13] == "2":
            chars[13] = "Z"
        for i in range(2, 7):
            chars[i] = {"0": "O", "1": "I", "5": "S", "8": "B"}.get(chars[i], chars[i])
        for i in range(7, 11):
            chars[i] = {"O": "0", "Q": "0", "I": "1", "L": "1", "S": "5", "B": "8"}.get(chars[i], chars[i])
        if chars[11] in ("0", "1"):
            chars[11] = "O" if chars[11] == "0" else "I"
        repaired = "".join(chars)
        if STRICT_GSTIN_RE.match(repaired):
            return repaired
    return clean if STRICT_GSTIN_RE.match(clean) else ""


def _extract_first(patterns: List[str], text: str) -> Optional[str]:
    for pat in patterns:
        m = re.search(pat, text, flags=re.IGNORECASE | re.MULTILINE)
        if m:
            val = m.group(1).strip(" :-\t")
            if val:
                return val
    return None


def _extract_amount(patterns: List[str], text: str) -> Optional[str]:
    for pat in patterns:
        matches = list(re.finditer(pat, text, flags=re.IGNORECASE | re.MULTILINE))
        if matches:
            raw = matches[-1].group(1)
            paise = to_paise(raw)
            if paise is not None:
                return paise_to_str(paise)
    return None


def _extract_line_items(text: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or len(line) < 8:
            continue
        if re.search(r"^(sr\.?|s\.?no|item|description|particulars|hsn|total|sub\s*total|cgst|sgst|igst|grand\s*total|taxable)", line, re.I):
            continue
        # Look for rows ending in numeric amounts, optionally with HSN/SAC
        tokens = re.split(r"\s{2,}|\t|\|", line)
        if len(tokens) < 3:
            continue
        nums = [to_paise(tok) for tok in tokens[1:]]
        valid_nums = [n for n in nums if n is not None and n >= 0]
        if not valid_nums:
            continue
        hsn_match = re.search(r"\b(\d{4,8})\b", line)
        hsn = hsn_match.group(1) if hsn_match else None
        desc = re.sub(r"^\d+[\.)]?\s*", "", tokens[0]).strip()
        if not desc or len(desc) < 2:
            continue
        taxable_paise = valid_nums[-1]
        unit_price_paise = valid_nums[-2] if len(valid_nums) >= 2 else taxable_paise
        items.append({
            "description": desc[:160],
            "hsn_sac": hsn,
            "quantity": 1,
            "unit": "NOS",
            "unit_price": paise_to_str(unit_price_paise),
            "discount": "0.00",
            "taxable_amount": paise_to_str(taxable_paise),
        })
    return items[:50]


def _confidence_tier(score: float) -> str:
    if score >= 0.85:
        return "high"
    if score >= 0.60:
        return "medium"
    return "low"


def extract_gst_invoice_fields(
    full_text: str,
    avg_ocr_confidence: float = 0.85,
    filename: str = "",
) -> Dict[str, Any]:
    """Extract structured Indian GST invoice fields, confidence scores, and deterministic validation."""
    upper = full_text.upper()

    # Document type classification
    doc_type = "tax_invoice"
    if re.search(r"\b(CREDIT\s*NOTE|CREDIT\s*MEMO|CR\.?\s*NOTE)\b", upper):
        doc_type = "credit_note"
    elif re.search(r"\b(DEBIT\s*NOTE|DEBIT\s*MEMO|DR\.?\s*NOTE)\b", upper):
        doc_type = "debit_note"
    elif re.search(r"\bBILL\s*OF\s*SUPPLY\b", upper):
        doc_type = "bill_of_supply"
    elif re.search(r"\b(PAYMENT\s*RECEIPT|RECEIPT)\b", upper):
        doc_type = "receipt"

    # GSTIN extraction (first valid = supplier, second distinct valid = customer)
    raw_gstins = GSTIN_CANDIDATE_RE.findall(upper)
    gstins: List[str] = []
    for cand in raw_gstins:
        rep = repair_gstin_ocr_noise(cand)
        if rep and rep not in gstins:
            gstins.append(rep)

    supplier_gstin = gstins[0] if len(gstins) >= 1 else ""
    customer_gstin = gstins[1] if len(gstins) >= 2 else ""

    # Supplier & Customer Names
    supplier_name = _extract_first([
        r"(?:Supplier|Seller|From|Billed\s*By|Vendor)\s*(?:Name)?\s*[:\-]\s*([^\n]{3,80})",
        r"^([A-Z][A-Za-z0-9\s&\.,'-]{3,70}(?:Pvt\.?\s*Ltd\.?|Private\s*Limited|LLP|Ltd\.?|Traders|Enterprises|Solutions|Systems|Industries|Services))",
    ], full_text) or ""

    customer_name = _extract_first([
        r"(?:Bill\s*To|Billed\s*To|Customer|Buyer|Recipient|Ship\s*To)\s*(?:Name)?\s*[:\-]\s*([^\n]{3,80})",
    ], full_text) or ""

    supplier_address = _extract_first([
        r"(?:Supplier\s*Address|Seller\s*Address|Regd\.?\s*Office|Address)\s*[:\-]\s*([^\n]{5,140})",
    ], full_text) or ""

    customer_address = _extract_first([
        r"(?:Billing\s*Address|Shipping\s*Address|Customer\s*Address)\s*[:\-]\s*([^\n]{5,140})",
    ], full_text) or ""

    # Invoice metadata
    invoice_number = _extract_first([
        r"(?:Invoice\s*(?:No\.?|Number|#)|Inv\.?\s*(?:No\.?|#)|Bill\s*No\.?|Credit\s*Note\s*No\.?)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-_]{2,40})",
    ], full_text) or ""

    raw_date = _extract_first([
        r"(?:Invoice\s*Date|Inv\.?\s*Date|Dated|Date)\s*[:\-]?\s*(\d{1,2}[-/.\s][A-Za-z0-9]{2,9}[-/.,\s]+\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2})",
    ], full_text)
    invoice_date = normalize_date(raw_date)

    raw_due_date = _extract_first([
        r"(?:Due\s*Date|Payment\s*Due)\s*[:\-]?\s*(\d{1,2}[-/.\s][A-Za-z0-9]{2,9}[-/.,\s]+\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2})",
    ], full_text)
    due_date = normalize_date(raw_due_date)

    place_of_supply = _extract_first([
        r"(?:Place\s*of\s*Supply|POS)\s*[:\-]\s*([A-Za-z\s\(\)0-9\-]{3,50})",
    ], full_text) or (STATE_BY_CODE.get(customer_gstin[:2]) if customer_gstin else "")

    payment_details = _extract_first([
        r"(?:Payment\s*(?:Terms|Mode|Details)|UPI|IFSC|Bank\s*Account)\s*[:\-]\s*([^\n]{3,80})",
    ], full_text) or ""

    # Amounts
    taxable_amount = _extract_amount([
        r"(?:Taxable\s*(?:Value|Amount)|Sub\s*Total|Assessable\s*Value)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)
    cgst = _extract_amount([
        r"(?:CGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)
    sgst = _extract_amount([
        r"(?:SGST|UTGST)(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)
    igst = _extract_amount([
        r"(?:IGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)
    cess = _extract_amount([
        r"(?:Cess(?:\s*@?\s*\d+(?:\.\d+)?%?)?)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)
    total_tax = _extract_amount([
        r"(?:Total\s*Tax|Total\s*GST)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)
    grand_total = _extract_amount([
        r"(?:Grand\s*Total|Total\s*Invoice\s*Value|Net\s*Payable|Invoice\s*Total|Total\s*Amount)\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([0-9,]+\.\d{1,2}|[0-9,]+)",
    ], full_text)

    line_items = _extract_line_items(full_text)

    structured = {
        "document_type": doc_type,
        "supplier": {
            "name": supplier_name,
            "gstin": supplier_gstin,
            "address": supplier_address,
        },
        "customer": {
            "name": customer_name,
            "gstin": customer_gstin,
            "address": customer_address,
        },
        "invoice": {
            "number": invoice_number,
            "date": invoice_date,
            "due_date": due_date,
            "place_of_supply": place_of_supply,
            "payment_details": payment_details,
        },
        "line_items": line_items,
        "tax": {
            "taxable_amount": taxable_amount,
            "cgst": cgst or "0.00",
            "sgst": sgst or "0.00",
            "igst": igst or "0.00",
            "cess": cess or "0.00",
            "total_tax": total_tax,
            "grand_total": grand_total,
        },
    }

    validation = validate_gst_invoice(structured)

    # Field-level confidence scoring
    gstin_score = 0.96 if (supplier_gstin and gstin_checksum_valid(supplier_gstin)) else (0.55 if supplier_gstin else 0.0)
    total_balanced = any(c["key"] == "grand_total" and c["status"] == "pass" for c in validation["checks"])
    total_score = 0.95 if (grand_total and total_balanced) else (0.65 if grand_total else 0.0)

    field_confidence = {
        "supplier_name": {"score": round(avg_ocr_confidence * (0.95 if supplier_name else 0.0), 3), "tier": _confidence_tier(avg_ocr_confidence) if supplier_name else "low"},
        "supplier_gstin": {"score": gstin_score, "tier": _confidence_tier(gstin_score)},
        "customer_name": {"score": round(avg_ocr_confidence * (0.9 if customer_name else 0.0), 3), "tier": _confidence_tier(avg_ocr_confidence * 0.9) if customer_name else "low"},
        "invoice_number": {"score": round(avg_ocr_confidence * (0.95 if invoice_number else 0.0), 3), "tier": _confidence_tier(avg_ocr_confidence) if invoice_number else "low"},
        "invoice_date": {"score": round(avg_ocr_confidence * (0.95 if invoice_date else 0.0), 3), "tier": _confidence_tier(avg_ocr_confidence) if invoice_date else "low"},
        "taxable_amount": {"score": round(avg_ocr_confidence * (0.9 if taxable_amount else 0.0), 3), "tier": _confidence_tier(avg_ocr_confidence * 0.9) if taxable_amount else "low"},
        "grand_total": {"score": total_score, "tier": _confidence_tier(total_score)},
    }

    overall_confidence = round(
        sum(v["score"] for v in field_confidence.values()) / max(len(field_confidence), 1),
        4,
    )

    return {
        "extracted": structured,
        "validation": validation,
        "field_confidence": field_confidence,
        "overall_confidence": overall_confidence,
        "confidence_tier": _confidence_tier(overall_confidence),
    }
