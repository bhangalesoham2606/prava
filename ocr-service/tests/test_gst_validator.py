"""Unit tests for the deterministic Indian GST validation engine."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.gst_validator import gstin_checksum_valid, normalize_date, to_paise, validate_gst_invoice
from app.gst_extractor import extract_gst_invoice_fields


def test_paise_conversion_no_float_drift():
    assert to_paise("₹1,23,456.78") == 12345678
    assert to_paise("2500.00") == 250000
    assert to_paise("5000") == 500000
    assert to_paise("0.10") == 10
    assert to_paise("19.995") == 2000


def test_date_normalization():
    assert normalize_date("25-10-2026") == "2026-10-25"
    assert normalize_date("25/10/2026") == "2026-10-25"
    assert normalize_date("15 Mar 2026") == "2026-03-15"
    assert normalize_date("2026-03-15") == "2026-03-15"


def test_gstin_checksum_validation():
    assert gstin_checksum_valid("27AAPFU0939F1ZV") is True
    assert gstin_checksum_valid("27AAPFU0939F1Z9") is False
    assert gstin_checksum_valid("INVALID") is False


def test_balanced_gst_invoice_passes():
    sample = {
        "supplier": {"name": "Bangalore Cloud Systems Pvt Ltd", "gstin": "27AAPFU0939F1ZV"},
        "customer": {"name": "Prava Enterprise", "gstin": ""},
        "invoice": {"number": "BCS/2026/109", "date": "2026-10-25"},
        "line_items": [{"description": "Cloud Hosting", "hsn_sac": "998315"}],
        "tax": {
            "taxable_amount": "100000.00",
            "cgst": "0.00",
            "sgst": "0.00",
            "igst": "18000.00",
            "cess": "0.00",
            "total_tax": "18000.00",
            "grand_total": "118000.00",
        },
    }
    res = validate_gst_invoice(sample)
    assert res["status"] == "balanced"
    assert res["discrepancies"] == []
    assert res["computed_paise"]["grand_total"] == 11800000


def test_discrepant_invoice_is_flagged_not_silently_fixed():
    sample = {
        "supplier": {"name": "Quantum Tech Pvt Ltd", "gstin": "27AAPFU0939F1ZV"},
        "customer": {"name": "Client Alpha"},
        "invoice": {"number": "QTS-88", "date": "2026-10-25"},
        "line_items": [],
        "tax": {
            "taxable_amount": "50000.00",
            "cgst": "4500.00",
            "sgst": "4500.00",
            "igst": "0.00",
            "cess": "0.00",
            "total_tax": "9000.00",
            "grand_total": "65000.00",  # intentional mismatch: 50000 + 9000 = 59000 != 65000
        },
    }
    res = validate_gst_invoice(sample)
    assert res["status"] == "discrepancies"
    assert any("Grand total mismatch" in d for d in res["discrepancies"])
    assert res["computed_paise"]["grand_total"] == 6500000  # preserved untouched


def test_extractor_parses_gst_text():
    text = """
    TAX INVOICE
    Supplier Name: Bangalore Cloud Systems Pvt Ltd
    GSTIN: 27AAPFU0939F1ZV
    Bill To: Prava Technologies Pvt Ltd
    Invoice No: BCS/2026/109
    Invoice Date: 25-10-2026
    Cloud Server Hosting  998315  100000.00
    Taxable Amount: 100,000.00
    IGST @ 18%: 18,000.00
    Grand Total: 118,000.00
    """
    out = extract_gst_invoice_fields(text, avg_ocr_confidence=0.92)
    assert out["extracted"]["supplier"]["gstin"] == "27AAPFU0939F1ZV"
    assert out["extracted"]["invoice"]["number"] == "BCS/2026/109"
    assert out["extracted"]["invoice"]["date"] == "2026-10-25"
    assert out["extracted"]["tax"]["grand_total"] == "118000.00"
    assert out["validation"]["status"] == "balanced"
