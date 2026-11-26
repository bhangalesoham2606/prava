import { describe, expect, it } from "vitest";
import {
  DOCUMENT_TYPE_INPUTS,
  DOCUMENT_TYPES,
  classifyDocumentTypeFromText,
  documentTypeDirection,
  documentTypeFamily,
  isInvoiceLikeDocument,
  normalizeDocumentType,
} from "../shared/documentTypes.js";
import { hasValidGstinChecksum, isValidGstinFormat, normalizeGstin } from "../shared/gstin.js";
import { stateFromGstin } from "../shared/gstStates.js";
import {
  minorToDecimalString,
  multiplyQuantityByRate,
  parseDecimalScaled,
  percentOfMinor,
  toMinorUnits,
  validateFinancials,
} from "./services/financialValidation.js";

describe("Canonical document types", () => {
  it("accepts every supported document type", () => {
    for (const type of DOCUMENT_TYPES) {
      expect(normalizeDocumentType(type)).toBe(type);
      expect(DOCUMENT_TYPE_INPUTS).toContain(type);
    }
    expect(DOCUMENT_TYPES).toEqual(
      expect.arrayContaining([
        "invoice",
        "bill",
        "receipt",
        "credit_note",
        "debit_note",
        "bank_statement",
        "purchase_invoice",
        "sales_invoice",
        "utility_bill",
        "other",
      ]),
    );
  });

  it("normalises aliases and casing", () => {
    expect(normalizeDocumentType("BILL")).toBe("bill");
    expect(normalizeDocumentType("Bill of Supply")).toBe("bill");
    expect(normalizeDocumentType("tax-invoice")).toBe("invoice");
    expect(normalizeDocumentType("Payment Receipt")).toBe("receipt");
    expect(normalizeDocumentType("credit memo")).toBe("credit_note");
    expect(normalizeDocumentType("DEBIT NOTE")).toBe("debit_note");
    expect(normalizeDocumentType("Account Statement")).toBe("bank_statement");
    expect(normalizeDocumentType("Electricity Bill")).toBe("utility_bill");
    expect(normalizeDocumentType("inward invoice")).toBe("purchase_invoice");
    expect(normalizeDocumentType("Outward Invoice")).toBe("sales_invoice");
    expect(normalizeDocumentType("auto")).toBeNull();
    expect(normalizeDocumentType("banana")).toBeNull();
    expect(normalizeDocumentType("")).toBeNull();
  });

  it("projects canonical types onto the legacy database enum", () => {
    expect(documentTypeFamily("bill")).toBe("invoice");
    expect(documentTypeFamily("purchase_invoice")).toBe("invoice");
    expect(documentTypeFamily("sales_invoice")).toBe("invoice");
    expect(documentTypeFamily("utility_bill")).toBe("invoice");
    expect(documentTypeFamily("credit_note")).toBe("credit_note");
    expect(documentTypeFamily("debit_note")).toBe("debit_note");
    expect(documentTypeFamily("receipt")).toBe("receipt");
    expect(documentTypeFamily("bank_statement")).toBe("bank_statement");
    expect(documentTypeFamily("other")).toBe("other");
    expect(documentTypeFamily(undefined)).toBe("other");
  });

  it("knows accounting direction and invoice-like types", () => {
    expect(documentTypeDirection("purchase_invoice")).toBe("purchase");
    expect(documentTypeDirection("sales_invoice")).toBe("sales");
    expect(documentTypeDirection("bill")).toBeNull();
    expect(isInvoiceLikeDocument("bill")).toBe(true);
    expect(isInvoiceLikeDocument("receipt")).toBe(false);
  });

  it("classifies documents from their own wording", () => {
    expect(classifyDocumentTypeFromText("TAX INVOICE\nInvoice No: A-1")).toBe("invoice");
    expect(classifyDocumentTypeFromText("PURCHASE BILL\nBill No: 22")).toBe("purchase_invoice");
    expect(classifyDocumentTypeFromText("SALES INVOICE\nInvoice No: 9")).toBe("sales_invoice");
    expect(classifyDocumentTypeFromText("BILL OF SUPPLY\nComposition taxable person")).toBe("bill");
    expect(classifyDocumentTypeFromText("CREDIT NOTE under Section 34")).toBe("credit_note");
    expect(classifyDocumentTypeFromText("DEBIT NOTE\nDebit Note No: DN-1")).toBe("debit_note");
    expect(classifyDocumentTypeFromText("PAYMENT RECEIPT\nAmount: 500")).toBe("receipt");
    expect(classifyDocumentTypeFromText("ELECTRICITY BILL\nMeter Reading: 9812")).toBe("utility_bill");
    expect(classifyDocumentTypeFromText("BANK STATEMENT\nOpening Balance 5,000.00")).toBe("bank_statement");
  });

  it("never assumes a document is an invoice from financial figures alone", () => {
    const text = "Total 1,18,000.00\nTax 18,000.00\nSubtotal 1,00,000.00\nQty 4 Rate 25,000.00";
    expect(classifyDocumentTypeFromText(text)).toBeNull();
    expect(classifyDocumentTypeFromText("")).toBeNull();
  });

  it("recognises a printed document title in the file name", () => {
    expect(classifyDocumentTypeFromText("", "electricity_bill_june.pdf")).toBe("utility_bill");
  });
});

describe("GSTIN validation", () => {
  it("validates both the format and the check digit", () => {
    expect(isValidGstinFormat("27AAPFU0939F1ZV")).toBe(true);
    expect(hasValidGstinChecksum("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstinFormat("27AAPFU0939F1ZA")).toBe(true);
    expect(hasValidGstinChecksum("27AAPFU0939F1ZA")).toBe(false);
    expect(isValidGstinFormat("12ABC")).toBe(false);
    expect(normalizeGstin(" 27aapfu0939f1zv ")).toBe("27AAPFU0939F1ZV");
  });

  it("derives the place of supply from the GSTIN state code", () => {
    expect(stateFromGstin("27AAPFU0939F1ZV")).toBe("27-Maharashtra");
    expect(stateFromGstin("29AAGCB5555M1Z8")).toBe("29-Karnataka");
    expect(stateFromGstin("")).toBeNull();
  });
});

describe("Exact decimal arithmetic", () => {
  it("parses Indian currency formats without floating point drift", () => {
    expect(toMinorUnits("₹1,23,456.78")).toBe(12345678);
    expect(toMinorUnits("1,23,456.78")).toBe(12345678);
    expect(toMinorUnits("Rs. 45,000/-")).toBe(4500000);
    expect(toMinorUnits("(1,234.50)")).toBe(-123450);
    expect(toMinorUnits("1180.5")).toBe(118050);
    expect(toMinorUnits("0.10")).toBe(10);
    expect(toMinorUnits("0.20")).toBe(20);
    expect(toMinorUnits("abc")).toBeNull();
    expect(toMinorUnits(null)).toBeNull();
  });

  it("multiplies quantity and rate exactly", () => {
    expect(multiplyQuantityByRate(2, "45000.00")).toBe(9000000);
    expect(multiplyQuantityByRate("1.5", "99.99")).toBe(14999); // 149.985 rounds half-up
    expect(multiplyQuantityByRate(null, 10)).toBeNull();
  });

  it("applies GST percentages half-up", () => {
    expect(percentOfMinor(10000000, 18)).toBe(1800000);
    expect(percentOfMinor(10000000, 9)).toBe(900000);
    expect(percentOfMinor(10000, "0.25")).toBe(25);
  });

  it("round-trips minor units to decimal strings", () => {
    expect(minorToDecimalString(11800000)).toBe("118000.00");
    expect(parseDecimalScaled("118000.00", 2)).toBe(11800000n);
  });
});

describe("Financial validation", () => {
  it("balances a CGST + SGST invoice", () => {
    const result = validateFinancials({
      amounts: { subtotal: 100000, taxable_value: 100000, cgst: 9000, sgst: 9000, total_tax: 18000, grand_total: 118000 },
      line_items: [{ description: "Service", quantity: 1, rate: 100000, line_total: 100000, tax_rate: 18, tax_amount: 18000 }],
    });
    expect(result.status).toBe("balanced");
    expect(result.discrepancies).toEqual([]);
    expect(result.extracted.grandTotalMinor).toBe(11800000);
  });

  it("includes round-off and other charges in the grand total check", () => {
    const result = validateFinancials({
      amounts: {
        taxable_value: 48000,
        cgst: 4320,
        sgst: 4320,
        total_tax: 8640,
        other_charges: 250,
        round_off: -0.4,
        grand_total: 56889.6,
      },
    });
    expect(result.status).toBe("balanced");
  });

  it("flags an inconsistent grand total and preserves the printed value", () => {
    const result = validateFinancials({
      amounts: { taxable_value: 50000, cgst: 4500, sgst: 4500, grand_total: 65000 },
      line_items: [{ description: "Goods", quantity: 1, rate: 50000, line_total: 50000 }],
    });
    expect(result.status).toBe("discrepancies");
    expect(result.extracted.grandTotalMinor).toBe(6500000);
    expect(result.calculated.grandTotalMinor).toBe(5900000);
    expect(result.discrepancies.join(" ")).toMatch(/Grand total .*mismatch/i);
  });

  it("flags a line item that does not equal quantity × rate", () => {
    const result = validateFinancials({
      amounts: { taxable_value: 1000, grand_total: 1000 },
      line_items: [{ description: "Widget", quantity: 2, rate: 400, line_total: 1000 }],
    });
    expect(result.status).toBe("discrepancies");
    expect(result.discrepancies.join(" ")).toMatch(/but the document prints/i);
  });

  it("reports insufficient data instead of inventing totals", () => {
    const result = validateFinancials({ amounts: { grand_total: null }, line_items: [] });
    expect(result.status).toBe("insufficient_data");
    expect(result.extracted.grandTotalMinor).toBeNull();
  });
});
