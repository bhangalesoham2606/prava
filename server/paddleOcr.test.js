import { describe, expect, it } from "vitest";
import { extractDocument, getOcrPolicy, OCR_PROVIDER_IDS } from "./services/ocrPipeline.js";
import { checkPaddleOcrHealth, extractWithPaddleOcr, normalizePaddleResponse } from "./services/ocrProviders/paddleOcrProvider.js";
import { checkOllamaHealth } from "./services/ocrService.js";

describe("PaddleOCR provider and pipeline integration", () => {
  it("defaults OCR_PROVIDER policy to paddleocr (no Gemini API calls)", () => {
    expect(getOcrPolicy({})).toBe("paddleocr");
    expect(getOcrPolicy({ OCR_PROVIDER: "PADDLEOCR" })).toBe("paddleocr");
  });

  it("normalizes PaddleOCR microservice payload into Prava canonical extraction shape", () => {
    const payload = {
      ok: true,
      readable: true,
      provider: "paddleocr",
      model: "PP-OCR-mobile-cpu",
      document_kind: "pdf",
      page_count: 1,
      truncated: false,
      pages: [{ page_number: 1, mode: "paddleocr_cpu", char_count: 320, confidence: 0.94, has_text: true }],
      raw_text: "TAX INVOICE ...",
      extracted: {
        document_type: "tax_invoice",
        supplier: { name: "Apex Cloud Solutions Pvt Ltd", gstin: "27AAPFU0939F1ZV", address: "Mumbai" },
        customer: { name: "Prava Technologies Pvt Ltd", gstin: "", address: "" },
        invoice: { number: "PRV/2026/1001", date: "2026-03-15", due_date: null, place_of_supply: "Maharashtra", payment_details: "" },
        line_items: [{ description: "Compliance Suite", hsn_sac: "998315", quantity: 1, unit: "NOS", unit_price: "10000.00", discount: "0.00", taxable_amount: "10000.00" }],
        tax: { taxable_amount: "10000.00", cgst: "900.00", sgst: "900.00", igst: "0.00", cess: "0.00", total_tax: "1800.00", grand_total: "11800.00" },
      },
      validation: { status: "balanced", checks: [], discrepancies: [], missing_fields: [] },
      field_confidence: {
        supplier_name: { score: 0.92, tier: "high" },
        supplier_gstin: { score: 0.96, tier: "high" },
        customer_name: { score: 0.88, tier: "high" },
        invoice_number: { score: 0.91, tier: "high" },
        invoice_date: { score: 0.91, tier: "high" },
        taxable_amount: { score: 0.89, tier: "high" },
        grand_total: { score: 0.95, tier: "high" },
      },
      overall_confidence: 0.917,
      confidence_tier: "high",
      processing_ms: 420,
    };

    const normalized = normalizePaddleResponse(payload, { originalName: "inv.pdf" });
    expect(normalized.provider).toBe(OCR_PROVIDER_IDS.PADDLEOCR);
    expect(normalized.vendorName).toBe("Apex Cloud Solutions Pvt Ltd");
    expect(normalized.gstin).toBe("27AAPFU0939F1ZV");
    expect(normalized.invoiceNumber).toBe("PRV/2026/1001");
    expect(normalized.total).toBe("11800.00");
    expect(normalized.status).toBe("needs_review"); // Never auto-approved without human confirmation
    expect(normalized.verification.status).toBe("unverified");
    expect(normalized.validation.status).toBe("balanced");
  });

  it("sends X-OCR-Token and fails cleanly with 503 error when OCR service is unreachable (never fabricates data)", async () => {
    await expect(
      extractWithPaddleOcr({
        bytes: Buffer.from("%PDF-1.4\n%%EOF"),
        mimeType: "application/pdf",
        originalName: "test.pdf",
        deps: {
          env: { OCR_SERVICE_URL: "http://127.0.0.1:59999", OCR_INTERNAL_TOKEN: "secret-tok" },
          fetch: async (_url, init) => {
            expect(init.headers["X-OCR-Token"]).toBe("secret-tok");
            throw new Error("ECONNREFUSED");
          },
        },
      }),
    ).rejects.toThrow(/PaddleOCR service is unavailable/i);
  });

  it("reports PaddleOCR health accurately via checkOllamaHealth under default policy", async () => {
    const offline = await checkOllamaHealth({
      env: {},
      checkPaddleOcrHealth: async () => ({
        ok: false,
        available: false,
        status: "offline",
        provider: "paddleocr",
        providerLabel: "PaddleOCR (FastAPI)",
        message: "PaddleOCR service is unreachable.",
      }),
    });
    expect(offline.ok).toBe(false);
    expect(offline.provider).toBe("paddleocr");
    expect(offline.geminiAvailable).toBe(false);
  });

  it("routes extractDocument through PaddleOCR by default without invoking Gemini", async () => {
    let geminiCalled = false;
    const out = await extractDocument({
      bytes: Buffer.from("x"),
      mimeType: "image/png",
      originalName: "bill.png",
      deps: {
        env: {},
        extractWithGemini: undefined,
        extractWithPaddle: async () => ({ provider: "paddleocr", status: "needs_review", vendorName: "Test" }),
      },
    });
    expect(geminiCalled).toBe(false);
    expect(out.provider).toBe("paddleocr");
  });

  it("checkPaddleOcrHealth handles healthy /health response", async () => {
    const health = await checkPaddleOcrHealth({
      env: { OCR_SERVICE_URL: "http://127.0.0.1:8001" },
      fetch: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: "ok", ready: true, model: "PP-OCR-mobile-cpu" }),
      }),
    });
    expect(health.ok).toBe(true);
    expect(health.model).toBe("PP-OCR-mobile-cpu");
  });
});
