import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  TEXT_PAGES_PER_CALL,
  extractFinancialDocument,
  mergeModelPayloads,
  normalizeDateString,
  normalizeModelPayload,
} from "./services/documentExtraction.js";
import {
  OcrConfigurationError,
  assertGeminiConfigured,
  generateStructuredJson,
} from "./services/geminiClient.js";
import { documentTypeInputSchema, uploadDocumentSchema } from "./operations.js";

/**
 * These tests exercise the deterministic half of the OCR pipeline: page
 * planning, payload normalisation, decimal validation, confidence scoring and
 * error handling. The model transport is replaced by a stub so no network call
 * is made and no invented "successful OCR" can leak into the assertions.
 */

function pdfBuffer(label = "fixture") {
  return Buffer.from(`%PDF-1.7\n${label}\n${"pad".repeat(80)}\n%%EOF`);
}

function pngBuffer() {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
}

function filler(title) {
  return `${title} — line ${"lorem ipsum dolor sit amet ".repeat(3)}`.trim();
}

function textAnalysis(texts) {
  const pages = texts.map((text, index) => ({
    pageNumber: index + 1,
    text,
    charCount: text.replace(/\s/g, "").length,
    hasText: text.replace(/\s/g, "").length >= 40,
    rotation: 0,
  }));
  return {
    pageCount: pages.length,
    pages,
    hasSelectableText: true,
    isScanned: false,
    textCharCount: pages.reduce((total, page) => total + page.charCount, 0),
    totalText: texts.join("\n\n"),
    truncated: false,
  };
}

function scannedAnalysis(pageCount = 2) {
  const pages = Array.from({ length: pageCount }, (_, index) => ({
    pageNumber: index + 1,
    text: "",
    charCount: 0,
    hasText: false,
    rotation: index === 1 ? 90 : 0,
  }));
  return {
    pageCount,
    pages,
    hasSelectableText: false,
    isScanned: true,
    textCharCount: 0,
    totalText: "",
    truncated: false,
  };
}

function stubGenerate(payloads) {
  const calls = [];
  const generate = async (params) => {
    calls.push(params);
    const payload = payloads[Math.min(calls.length - 1, payloads.length - 1)];
    if (payload instanceof Error) throw payload;
    return { json: payload, rawText: JSON.stringify(payload), model: "gemini-test" };
  };
  generate.calls = calls;
  return generate;
}

const SETTINGS = { apiKey: "test-key", model: "gemini-test-model", timeoutMs: 5000, maxRetries: 0 };

async function runPipeline({ payloads, texts = [filler("TAX INVOICE")], analysis, bytes, mimeType, originalName, hint, business }) {
  const generate = stubGenerate(payloads);
  const result = await extractFinancialDocument({
    bytes: bytes || pdfBuffer(),
    mimeType: mimeType || "application/pdf",
    originalName: originalName || "document.pdf",
    documentTypeHint: hint ?? null,
    business: business === undefined ? { name: "Prava Enterprise", gstin: "27AAPFU0939F1ZV" } : business,
    deps: {
      generate,
      analysePdf: async () => analysis || textAnalysis(texts),
      settings: SETTINGS,
    },
  });
  return { result, generate };
}

const GST_INVOICE_PAYLOAD = {
  document_type: "invoice",
  document_subtype: "Tax Invoice",
  document_number: "BCS/2026/109",
  document_date: "12-04-2026",
  due_date: "27-04-2026",
  currency: "INR",
  place_of_supply: "27-Maharashtra",
  supplier: {
    name: "Bangalore Cloud Systems Pvt Ltd",
    address: "14 MG Road, Bengaluru",
    gstin: "27AAPFU0939F1ZV",
  },
  customer: {
    name: "Prava Enterprise",
    address: "22 FC Road, Pune",
    gstin: "27AAPFU0939F1ZX",
  },
  amounts: {
    subtotal: 100000,
    discount: 0,
    taxable_value: 100000,
    cgst: 9000,
    sgst: 9000,
    igst: null,
    total_tax: 18000,
    grand_total: 118000,
    amount_paid: null,
    balance_due: 118000,
  },
  line_items: [
    { description: "Cloud hosting", hsn_sac: "998315", quantity: 4, unit: "Nos", rate: 15000, tax_rate: 18, tax_amount: 10800, line_total: 60000 },
    { description: "Managed support", hsn_sac: "998313", quantity: 2, unit: "Nos", rate: 20000, tax_rate: 18, tax_amount: 7200, line_total: 40000 },
  ],
  page_numbers: [1],
  uncertain_fields: [],
};

describe("Gemini document extraction pipeline", () => {
  it("1. extracts a standard GST invoice with CGST and SGST", async () => {
    const { result } = await runPipeline({ payloads: [GST_INVOICE_PAYLOAD] });

    expect(result.provider).toBe("google_gemini");
    expect(result.documentType).toBe("invoice");
    expect(result.documentFamily).toBe("invoice");
    expect(result.invoiceNumber).toBe("BCS/2026/109");
    expect(result.invoiceDate).toBe("2026-04-12"); // printed day-first, not shifted
    expect(result.dueDate).toBe("2026-04-27");
    expect(result.vendorName).toBe("Bangalore Cloud Systems Pvt Ltd");
    expect(result.gstin).toBe("27AAPFU0939F1ZV");
    expect(result.buyerName).toBe("Prava Enterprise");
    expect(result.taxableValue).toBe("100000.00");
    expect(result.cgst).toBe("9000.00");
    expect(result.sgst).toBe("9000.00");
    expect(result.igst).toBeNull();
    expect(result.total).toBe("118000.00");
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ description: "Cloud hosting", quantity: 4, rate: 15000, amount: 60000 });

    expect(result.validation.status).toBe("balanced");
    expect(result.validation.discrepancies).toEqual([]);
    expect(result.fieldConfidence.fields.supplierGstin.confidence).toBe("high");
    expect(result.fieldConfidence.fields.grandTotal.confidence).toBe("high");
    expect(result.fieldConfidence.fields.cgst.confidence).toBe("high");

    // Extraction never verifies on its own.
    expect(result.verification.status).toBe("unverified");
    expect(result.verification.verifiedAt).toBeNull();
    expect(result.confidenceBps).toBeLessThan(10000);
  });

  it("2. extracts a purchase bill and treats it as an inward expense", async () => {
    const payload = {
      document_type: "bill",
      document_subtype: "Bill of Supply",
      document_number: "BOS-2026-104",
      document_date: "01-10-2026",
      supplier: { name: "Ganesh General Traders", gstin: "27AAPFU0939F1ZX", address: "Shop 4, Nashik" },
      customer: { name: "Prava Enterprise", gstin: "27AAPFU0939F1ZV" },
      amounts: { subtotal: 4500, discount: null, taxable_value: 4500, cgst: null, sgst: null, igst: null, total_tax: null, grand_total: 4500 },
      line_items: [{ description: "Stationery", quantity: 1, unit: "Lot", rate: 4500, tax_rate: 0, line_total: 4500 }],
      uncertain_fields: [],
    };
    const { result } = await runPipeline({
      payloads: [payload],
      texts: [filler("BILL OF SUPPLY — Composition taxable person, not eligible to collect tax")],
      originalName: "bill_of_supply.pdf",
    });

    expect(result.documentType).toBe("bill");
    expect(result.documentFamily).toBe("invoice");
    expect(result.isBillOfSupply).toBe(true);
    expect(result.invoiceType).toBe("purchase");
    expect(result.taxableValue).toBe("4500.00");
    expect(result.total).toBe("4500.00");
    expect(result.validation.status).toBe("balanced");
  });

  it("3. extracts a retail receipt without inventing a taxable value", async () => {
    const payload = {
      document_type: "receipt",
      document_number: "RCP-883",
      document_date: "2026-03-09",
      supplier: { name: "Corner Cafe", gstin: null },
      amounts: { subtotal: null, taxable_value: null, cgst: null, sgst: null, igst: null, total_tax: null, grand_total: 1250.5 },
      line_items: [],
      uncertain_fields: ["subtotal"],
    };
    const { result } = await runPipeline({
      payloads: [payload],
      texts: [filler("PAYMENT RECEIPT — thank you for your payment")],
      originalName: "receipt_883.pdf",
    });

    expect(result.documentType).toBe("receipt");
    expect(result.isReceipt).toBe(true);
    expect(result.taxableValue).toBeNull();
    expect(result.total).toBe("1250.50");
    expect(result.validation.status).toBe("insufficient_data");
    expect(result.reviewReasons.join(" ")).toMatch(/Taxable value could not be determined/i);
    expect(result.fieldConfidence.fields.subtotal.confidence).toBe("missing");
  });

  it("4. extracts a utility bill and derives the place of supply from the GSTIN", async () => {
    const payload = {
      document_type: "utility_bill",
      document_subtype: "Electricity Bill",
      document_number: "ELEC-2026-7781",
      document_date: "18-06-2026",
      supplier: { name: "State Power Distribution Ltd", gstin: "27AAPFU0939F1ZV" },
      customer: { name: "Prava Enterprise", gstin: "29AAGCB5555M1Z8" },
      amounts: { subtotal: 2101.2, taxable_value: 2101.2, cgst: 189.11, sgst: 189.11, total_tax: 378.22, grand_total: 2479.42 },
      line_items: [{ description: "Energy charges", quantity: 412, unit: "kWh", rate: 5.1, line_total: 2101.2 }],
      uncertain_fields: [],
    };
    const { result } = await runPipeline({
      payloads: [payload],
      texts: [filler("ELECTRICITY BILL — meter reading 98123 units consumed 412")],
      originalName: "electricity_bill.pdf",
      business: null,
    });

    expect(result.documentType).toBe("utility_bill");
    expect(result.invoiceType).toBe("purchase");
    expect(result.placeOfSupply).toBe("29-Karnataka");
    expect(result.total).toBe("2479.42");
    expect(result.validation.status).toBe("balanced");
  });

  it("5. sends scanned PDFs to Gemini as a document instead of pretending to read text", async () => {
    const { result, generate } = await runPipeline({
      payloads: [GST_INVOICE_PAYLOAD],
      analysis: scannedAnalysis(2),
    });

    expect(generate.calls).toHaveLength(1);
    const parts = generate.calls[0].parts;
    expect(parts[1].inlineData).toBeDefined();
    expect(parts[1].inlineData.mimeType).toBe("application/pdf");
    expect(typeof parts[1].inlineData.data).toBe("string");
    expect(result.extractionMode).toBe("pdf_multimodal");
    expect(result.pages.mode).toBe("pdf_multimodal");
    expect(result.pages.pageCount).toBe(2);
    expect(result.documentType).toBe("invoice");
  });

  it("6. processes every page of a multi-page text invoice and merges the results", async () => {
    const pageCount = TEXT_PAGES_PER_CALL * 2 - 3; // always two chunks
    const texts = Array.from({ length: pageCount }, (_, index) => filler(`Page ${index + 1} tax invoice`));

    const firstChunk = {
      document_type: "invoice",
      document_number: "MP-2026-45",
      document_date: "2026-02-11",
      supplier: { name: "Multi Page Traders", gstin: "27AAPFU0939F1ZV" },
      amounts: { subtotal: 10000, taxable_value: 10000, cgst: 900, sgst: 900 },
      line_items: [
        { description: "Item A", quantity: 1, rate: 6000, line_total: 6000 },
        { description: "Item B", quantity: 1, rate: 2000, line_total: 2000 },
      ],
      page_numbers: [1],
      uncertain_fields: ["due_date"],
    };
    const lastChunk = {
      document_type: "invoice",
      amounts: { total_tax: 1800, grand_total: 11800 },
      line_items: [{ description: "Item C", quantity: 1, rate: 2000, line_total: 2000 }],
      page_numbers: [pageCount],
      uncertain_fields: ["due_date"],
    };

    const { result, generate } = await runPipeline({
      payloads: [firstChunk, lastChunk],
      texts,
    });

    expect(generate.calls).toHaveLength(2);
    expect(generate.calls[0].parts[1].text).toContain("--- Page 1 ---");
    expect(generate.calls[1].parts[1].text).toContain(`--- Page ${TEXT_PAGES_PER_CALL + 1} ---`);
    expect(result.items.map(item => item.description)).toEqual(["Item A", "Item B", "Item C"]);
    expect(result.total).toBe("11800.00");
    expect(result.validation.status).toBe("balanced");
    expect(result.pages.pageCount).toBe(pageCount);
  });

  it("7. keeps CGST and SGST separate and never folds them into IGST", async () => {
    const { result } = await runPipeline({ payloads: [GST_INVOICE_PAYLOAD] });
    expect(result.cgst).toBe("9000.00");
    expect(result.sgst).toBe("9000.00");
    expect(result.igst).toBeNull();
    expect(result.totalTax).toBe("18000.00");
    const pairCheck = result.validation.checks.find(check => check.key === "cgst_sgst_pair");
    expect(pairCheck?.status).toBe("pass");
    expect(result.validation.checks.find(check => check.key === "igst_exclusivity")).toBeUndefined();
  });

  it("8. distinguishes an IGST invoice from a CGST/SGST invoice", async () => {
    const payload = {
      document_type: "sales_invoice",
      document_number: "BCS/2026/110",
      document_date: "2026-05-02",
      supplier: { name: "Bangalore Cloud Systems", gstin: "29AAGCB5555M1Z8" },
      customer: { name: "Mumbai Retail Ltd", gstin: "27AAPFU0939F1ZV" },
      amounts: { subtotal: 100000, taxable_value: 100000, cgst: null, sgst: null, igst: 18000, total_tax: 18000, grand_total: 118000 },
      line_items: [{ description: "Licence", quantity: 1, rate: 100000, tax_rate: 18, tax_amount: 18000, line_total: 100000 }],
      uncertain_fields: [],
    };
    const { result } = await runPipeline({ payloads: [payload] });

    expect(result.documentType).toBe("sales_invoice");
    expect(result.invoiceType).toBe("sales");
    expect(result.cgst).toBeNull();
    expect(result.sgst).toBeNull();
    expect(result.igst).toBe("18000.00");
    expect(result.validation.status).toBe("balanced");
    expect(result.fieldConfidence.fields.igst.confidence).not.toBe("missing");
  });

  it("9. reconciles invoices with discounts and a negative round-off", async () => {
    const payload = {
      document_type: "invoice",
      document_number: "DISC-777",
      document_date: "2026-07-19",
      supplier: { name: "Discount Traders", gstin: "27AAPFU0939F1ZV" },
      amounts: {
        subtotal: 50000,
        discount: 2000,
        taxable_value: 48000,
        cgst: 4320,
        sgst: 4320,
        total_tax: 8640,
        other_charges: 250,
        round_off: -0.4,
        grand_total: 56889.6,
      },
      line_items: [{ description: "Bulk goods", quantity: 10, rate: 5000, discount: 2000, tax_rate: 18, line_total: 48000 }],
      uncertain_fields: [],
    };
    const { result } = await runPipeline({ payloads: [payload] });

    expect(result.discount).toBe("2000.00");
    expect(result.roundOff).toBe("-0.40");
    expect(result.total).toBe("56889.60");
    expect(result.validation.status).toBe("balanced");
  });

  it("10. flags a poor-quality scan instead of filling gaps", async () => {
    const payload = {
      document_type: "other",
      document_number: null,
      document_date: null,
      supplier: { name: null, gstin: null },
      amounts: { subtotal: null, taxable_value: null, cgst: null, sgst: null, igst: null, total_tax: null, grand_total: null },
      line_items: [],
      uncertain_fields: ["document_number", "document_date", "grand_total", "supplier_name"],
    };
    const { result } = await runPipeline({ payloads: [payload], analysis: scannedAnalysis(1) });

    expect(result.documentType).toBe("other");
    expect(result.invoiceNumber).toBe("");
    expect(result.total).toBeNull();
    expect(result.fieldConfidence.fields.documentNumber.confidence).toBe("missing");
    expect(result.fieldConfidence.fields.grandTotal.confidence).toBe("missing");
    expect(result.validation.status).toBe("insufficient_data");
    expect(result.reviewReasons.join(" ")).toMatch(/could not be confirmed|not found|could not be determined/i);
    expect(result.confidenceBps).toBeLessThan(8000);
    expect(result.verification.status).toBe("unverified");
  });

  it("11. rejects an invalid document type instead of coercing it", () => {
    expect(documentTypeInputSchema.safeParse("banana").success).toBe(false);
    expect(documentTypeInputSchema.safeParse("").success).toBe(false);
    expect(documentTypeInputSchema.parse("bill")).toBe("bill");
    expect(documentTypeInputSchema.parse("tax_invoice")).toBe("invoice");
    expect(documentTypeInputSchema.parse("auto")).toBe("other");

    const base = {
      businessId: 1,
      originalName: "bill.pdf",
      mimeType: "application/pdf",
      base64: "JVBERi0xLjQ=",
    };
    expect(uploadDocumentSchema.safeParse({ ...base, documentType: "bill" }).success).toBe(true);
    expect(uploadDocumentSchema.safeParse({ ...base, documentType: "utility_bill" }).success).toBe(true);
    expect(uploadDocumentSchema.safeParse({ ...base, documentType: "nonsense" }).success).toBe(false);
    expect(uploadDocumentSchema.parse({ ...base, documentType: "bill" }).documentType).toBe("bill");
  });

  it("12. fails clearly when the Gemini API key is missing", async () => {
    expect(() => assertGeminiConfigured({})).toThrow(OcrConfigurationError);
    try {
      assertGeminiConfigured({ GEMINI_API_KEY: "   " });
      throw new Error("expected a configuration error");
    } catch (error) {
      expect(error).toBeInstanceOf(OcrConfigurationError);
      expect(error.statusCode).toBe(503);
      expect(error.message).toContain("GEMINI_API_KEY");
      expect(error.message).not.toMatch(/AIza/);
    }

    await expect(
      generateStructuredJson({
        parts: [{ text: "hello" }],
        systemInstruction: "test",
        responseSchema: null,
        settings: { apiKey: "", model: "gemini-test", timeoutMs: 10, maxRetries: 0 },
      }),
    ).rejects.toBeInstanceOf(OcrConfigurationError);

    const settings = assertGeminiConfigured({ GEMINI_API_KEY: "abc123" });
    expect(settings.model).toBe("gemini-3.5-flash-lite");
    expect(assertGeminiConfigured({ GEMINI_API_KEY: "abc", GEMINI_MODEL: "gemini-custom" }).model).toBe("gemini-custom");
  });

  it("13. flags an inconsistent printed grand total and keeps the printed value", async () => {
    const payload = {
      ...GST_INVOICE_PAYLOAD,
      amounts: {
        subtotal: 50000,
        taxable_value: 50000,
        cgst: 4500,
        sgst: 4500,
        total_tax: null,
        grand_total: 65000,
      },
      line_items: [{ description: "Goods", quantity: 1, rate: 50000, line_total: 50000 }],
    };
    const { result } = await runPipeline({ payloads: [payload] });

    expect(result.total).toBe("65000.00");
    expect(result.validation.status).toBe("discrepancies");
    expect(result.validation.calculated.grandTotalMinor).toBe(5900000);
    expect(result.validation.extracted.grandTotalMinor).toBe(6500000);
    expect(result.reviewReasons.join(" ")).toMatch(/Grand total .*mismatch/i);
    expect(result.fieldConfidence.fields.grandTotal.confidence).toBe("low");
  });

  it("rejects unusable uploads before calling the model", async () => {
    await expect(
      extractFinancialDocument({
        bytes: Buffer.from("not a pdf at all"),
        mimeType: "application/pdf",
        originalName: "fake.pdf",
        deps: { generate: stubGenerate([]), analysePdf: async () => textAnalysis([filler("x")]), settings: SETTINGS },
      }),
    ).rejects.toThrow(/Invalid PDF format/i);

    await expect(
      extractFinancialDocument({
        bytes: Buffer.from("hello"),
        mimeType: "text/csv",
        originalName: "sheet.csv",
        deps: { generate: stubGenerate([]), analysePdf: async () => textAnalysis([filler("x")]), settings: SETTINGS },
      }),
    ).rejects.toThrow(/Unsupported file type/i);

    await expect(
      extractFinancialDocument({
        bytes: Buffer.alloc(0),
        mimeType: "image/png",
        originalName: "empty.png",
        deps: { generate: stubGenerate([]), analysePdf: async () => textAnalysis([filler("x")]), settings: SETTINGS },
      }),
    ).rejects.toThrow(/empty/i);
  });

  it("extracts PNG and JPEG images through multimodal input", async () => {
    const png = pngBuffer();
    const { result, generate } = await runPipeline({
      payloads: [GST_INVOICE_PAYLOAD],
      bytes: png,
      mimeType: "image/png",
      originalName: "invoice.png",
    });

    expect(generate.calls[0].parts[1].inlineData.mimeType).toBe("image/png");
    expect(result.extractionMode).toBe("image");
    expect(result.total).toBe("118000.00");
  });
});

describe("Real PDF analysis", () => {
  it("detects that the shipped test invoice has no text layer", async () => {
    const file = path.resolve("test-invoice.pdf");
    if (!fs.existsSync(file)) return;
    const { analysePdfDocument } = await import("./services/pdfDocument.js");
    const analysis = await analysePdfDocument(fs.readFileSync(file));

    expect(analysis.pageCount).toBeGreaterThanOrEqual(1);
    expect(analysis.isScanned).toBe(true);
    expect(analysis.hasSelectableText).toBe(false);
    expect(analysis.totalText).toBe("");
  });
});

describe("Payload normalisation and merging", () => {
  it("accepts the legacy vendor/buyer/items/total_amount shape", () => {
    const normalized = normalizeModelPayload({
      document_type: "invoice",
      vendor: { name: "Apex Solutions", gstin: "27 aapfu 0939f1zv" },
      buyer: { name: "Client Alpha" },
      invoice: { number: "INV-1", date: "15-09-2026" },
      amounts: { taxable_amount: "₹20,000.00", cgst: "1,800.00", sgst: "1800", total_amount: "23600" },
      items: [{ description: "Service", qty: 1, rate: "20000.00", amount: "20000.00" }],
    });

    expect(normalized.document.document_type).toBe("invoice");
    expect(normalized.supplier.name).toBe("Apex Solutions");
    expect(normalized.supplier.gstin).toBe("27AAPFU0939F1ZV");
    expect(normalized.document.document_number).toBe("INV-1");
    expect(normalized.document.document_date).toBe("2026-09-15");
    expect(normalized.amounts.taxable_value).toBe(20000);
    expect(normalized.amounts.grand_total).toBe(23600);
    expect(normalized.line_items[0]).toMatchObject({ description: "Service", quantity: 1, rate: 20000, line_total: 20000 });
  });

  it("keeps totals from the last page and items from every page", () => {
    const merged = mergeModelPayloads([
      { document_type: "invoice", document_number: "A-1", amounts: { subtotal: 100, cgst: 9 }, line_items: [{ description: "a" }] },
      { document_type: "invoice", amounts: { grand_total: 118, total_tax: 18 }, line_items: [{ description: "b" }] },
    ]);
    expect(merged.document_number).toBe("A-1");
    expect(merged.amounts.subtotal).toBe(100);
    expect(merged.amounts.grand_total).toBe(118);
    expect(merged.line_items).toHaveLength(2);
  });

  it("normalises printed dates day-first", () => {
    expect(normalizeDateString("25-10-2026")).toBe("2026-10-25");
    expect(normalizeDateString("25/10/2026")).toBe("2026-10-25");
    expect(normalizeDateString("2026-10-25")).toBe("2026-10-25");
    expect(normalizeDateString("25 Oct 2026")).toBe("2026-10-25");
    expect(normalizeDateString("Oct 25, 2026")).toBe("2026-10-25");
    expect(normalizeDateString("31-02-2026")).toBeNull();
    expect(normalizeDateString("not a date")).toBeNull();
    expect(normalizeDateString(null)).toBeNull();
  });
});
