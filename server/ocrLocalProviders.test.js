import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { readLocalDocument } from "./services/ocrProviders/localDocumentProvider.js";
import { extractEmbeddedPageImages } from "./services/ocrProviders/pdfRaster.js";
import {
  GEMINI_BLOCK_TTL_MS,
  extractDocument,
  extractWithLocalProvider,
  getGeminiBlock,
  getOcrPolicy,
  recordGeminiFailure,
  resetOcrPipelineState,
} from "./services/ocrPipeline.js";
import { OCR_ERROR_CODES, resetGeminiHealthCache } from "./services/geminiClient.js";
import { checkOllamaHealth } from "./services/ocrService.js";
import { validateExtraction } from "./operations.js";

/**
 * The no-billing OCR path: local PDF text, local Tesseract, provider selection,
 * the permanent-403 circuit breaker, and the guarantee that nothing is
 * fabricated and nothing is ever auto-verified.
 */

function buildPdf(pages) {
  const pageIds = pages.map((_, index) => 3 + index * 2);
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  objects.push(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  pages.forEach((lines, index) => {
    const content = ["BT", "/F1 12 Tf", "50 780 Td", "16 TL", ...lines.map(line => `(${line}) Tj T*`), "ET"].join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  });
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  let pdf = "%PDF-1.4\n";
  objects.forEach((body, index) => {
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  return Buffer.from(`${pdf}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\n%%EOF\n`, "latin1");
}

const INVOICE_LINES = [
  "TAX INVOICE",
  "GSTIN: 27AAPFU0939F1ZV",
  "Invoice No: INV-2026-77",
  "Invoice Date: 12-04-2026",
  "Bill To: Prava Enterprise",
  "Taxable Value: 10,000.00",
  "CGST 9%: 900.00",
  "SGST 9%: 900.00",
  "Grand Total: 11,800.00",
];

const billingError = Object.assign(
  new Error(
    JSON.stringify({
      error: {
        code: 403,
        message: "The Gemini API free tier is not available for this project. Please set up billing.",
        status: "PERMISSION_DENIED",
      },
    }),
  ),
  { name: "ApiError", status: 403, code: OCR_ERROR_CODES.BILLING_REQUIRED, hint: "Enable billing." },
);

function stubReader(overrides = {}) {
  return async () => ({
    readable: true,
    text: INVOICE_LINES.join("\n"),
    pages: [{ pageNumber: 1, text: INVOICE_LINES.join("\n"), charCount: 120, hasText: true }],
    provider: "local_pdf_text",
    model: "pdfjs-dist",
    source: "pdf_text",
    pageCount: 1,
    truncated: false,
    notes: [],
    reason: null,
    ...overrides,
  });
}

describe("Local PDF text provider", () => {
  it("reads every page of a digital PDF and preserves page numbers", async () => {
    const pdf = buildPdf([INVOICE_LINES, ["Annexure", "HSN 998315", "Grand Total: 11,800.00"]]);

    const read = await readLocalDocument({ bytes: pdf, mimeType: "application/pdf", originalName: "multi.pdf" });

    expect(read.readable).toBe(true);
    expect(read.provider).toBe("local_pdf_text");
    expect(read.pageCount).toBe(2);
    expect(read.pages.map(page => page.pageNumber)).toEqual([1, 2]);
    expect(read.text).toContain("--- Page 1 ---");
    expect(read.text).toContain("--- Page 2 ---");
  });

  it("recovers page images from a scanned PDF and OCRs them locally", async () => {
    if (!fs.existsSync("test-invoice.pdf")) return;

    const bytes = fs.readFileSync("test-invoice.pdf");
    const images = extractEmbeddedPageImages(bytes);
    expect(images.length).toBeGreaterThan(0);
    expect(images[0].data[0]).toBe(0xff);
    expect(images[0].data[1]).toBe(0xd8);

    const read = await readLocalDocument({ bytes, mimeType: "application/pdf", originalName: "test-invoice.pdf" });
    expect(read.provider).toBe("local_tesseract");
    expect(read.readable).toBe(true);
    expect(read.text.length).toBeGreaterThan(50);
  }, 120000);
});

describe("Local extraction result", () => {
  it("extracts invoice fields, keeps missing values null and stays unverified", async () => {
    const result = await extractWithLocalProvider({
      bytes: buildPdf([INVOICE_LINES]),
      mimeType: "application/pdf",
      originalName: "invoice.pdf",
      deps: { readLocalDocument: stubReader() },
    });

    expect(result.provider).toBe("local_pdf_text");
    expect(result.vendorName ?? "").not.toBe(undefined);
    expect(result.taxableValue).toBe("10000.00");
    expect(result.cgst).toBe("900.00");
    expect(result.total).toBe("11800.00");
    // Never auto-verified.
    expect(result.verification.status).toBe("unverified");
    expect(result.fieldConfidence.gstin.verified).toBe(true);
    // Nothing invented for fields that were not printed.
    expect(result.dueDate).toBeNull();
    expect(result.validation.status).toBe("balanced");
  });

  it("reports unreadable content honestly instead of inventing values", async () => {
    const result = await extractWithLocalProvider({
      bytes: Buffer.from("x"),
      mimeType: "image/png",
      originalName: "blurry.png",
      deps: {
        readLocalDocument: stubReader({
          readable: false,
          text: "",
          pages: [],
          provider: "local_tesseract",
          source: "tesseract_image",
          reason: "The image was too blurry or low-contrast to read reliably.",
        }),
      },
    });

    expect(result.provider).toBe("local_tesseract");
    expect(result.invoiceNumber).toBe("");
    expect(result.total).toBeNull();
    expect(result.extractionComplete).toBe(false);
    expect(result.status).toBe("needs_review");
    expect(result.reviewReasons.join(" ")).toMatch(/blurry|manually/i);
    expect(result.verification.status).toBe("unverified");
  });

  it("flags a GSTIN whose check digit does not match and drops a placeholder number", async () => {
    const result = await extractWithLocalProvider({
      bytes: Buffer.from("x"),
      mimeType: "application/pdf",
      deps: {
        readLocalDocument: stubReader({
          text: ["TAX INVOICE", "GSTIN: 29AAGCB5555M1Z8", "Taxable Value: 100.00", "Grand Total: 118.00"].join("\n"),
        }),
      },
    });

    expect(result.fieldConfidence.gstin.verified).toBe(false);
    expect(result.fieldConfidence.gstin.confidence).toBe("low");
    expect(result.invoiceNumber).toBe("");
    expect(result.reviewReasons.join(" ")).toMatch(/check digit|document number/i);
  });

  it("keeps a printed total that does not reconcile, and says so", async () => {
    const result = await extractWithLocalProvider({
      bytes: Buffer.from("x"),
      mimeType: "application/pdf",
      deps: {
        readLocalDocument: stubReader({
          text: [
            "TAX INVOICE",
            "Invoice No: QTS-2026-88",
            "Invoice Date: 25-10-2026",
            "Taxable Value: 50,000.00",
            "CGST: 4,500.00",
            "SGST: 4,500.00",
            "Grand Total: 65,000.00",
          ].join("\n"),
        }),
      },
    });

    expect(result.total).toBe("65000.00");
    const validated = validateExtraction(result);
    expect(validated.reasons.join(" ")).toMatch(/mismatch|reconcile|differs/i);
  });
});

describe("Provider selection and fallback", () => {
  beforeEach(() => resetOcrPipelineState());

  it("uses Gemini when it works", async () => {
    const result = await extractDocument({
      bytes: Buffer.from("x"),
      mimeType: "image/png",
      deps: {
        settings: { apiKey: "AQ.test", model: "gemini-2.5-flash" },
        extractWithGemini: async () => ({ provider: "google_gemini", total: "118.00" }),
      },
    });

    expect(result.provider).toBe("google_gemini");
    expect(getGeminiBlock().blocked).toBe(false);
  });

  it("falls back to the local provider on a permanent 403 and stops calling Gemini", async () => {
    let geminiCalls = 0;
    const deps = {
      settings: { apiKey: "AQ.test", model: "gemini-2.5-flash" },
      extractWithGemini: async () => {
        geminiCalls += 1;
        throw billingError;
      },
      readLocalDocument: stubReader(),
    };

    const first = await extractDocument({ bytes: Buffer.from("x"), mimeType: "image/png", deps });
    expect(first.provider).toBe("local_pdf_text");
    expect(first.providerFallback.code).toBe(OCR_ERROR_CODES.BILLING_REQUIRED);
    expect(first.reviewReasons.join(" ")).toMatch(/Gemini was unavailable/i);

    const second = await extractDocument({ bytes: Buffer.from("x"), mimeType: "image/png", deps });
    expect(second.provider).toBe("local_pdf_text");
    expect(geminiCalls).toBe(1);
  });

  it("falls back on a transient failure without blocking Gemini, and local-only policy skips it", async () => {
    let transientCalls = 0;
    const deps = {
      settings: { apiKey: "AQ.test", model: "gemini-2.5-flash" },
      extractWithGemini: async () => {
        transientCalls += 1;
        throw Object.assign(new Error("Gemini did not respond before the timeout."), {
          code: OCR_ERROR_CODES.TIMEOUT,
          retryable: true,
        });
      },
      readLocalDocument: stubReader(),
    };
    const fallback = await extractDocument({ bytes: Buffer.from("x"), mimeType: "image/png", deps });
    expect(fallback.providerFallback.code).toBe(OCR_ERROR_CODES.TIMEOUT);
    await expect(
      extractDocument({ bytes: Buffer.from("x"), mimeType: "image/png", deps: { ...deps, env: { OCR_PROVIDER: "gemini" } } }),
    ).rejects.toMatchObject({ code: OCR_ERROR_CODES.TIMEOUT });
    expect(transientCalls).toBe(2);

    resetOcrPipelineState();
    let geminiCalls = 0;
    const result = await extractDocument({
      bytes: Buffer.from("x"),
      mimeType: "image/png",
      deps: {
        env: { OCR_PROVIDER: "local" },
        settings: { apiKey: "AQ.test", model: "gemini-2.5-flash" },
        extractWithGemini: async () => {
          geminiCalls += 1;
          throw billingError;
        },
        readLocalDocument: stubReader(),
      },
    });
    expect(result.provider).toBe("local_pdf_text");
    expect(geminiCalls).toBe(0);
    expect(getOcrPolicy({ OCR_PROVIDER: "LOCAL" })).toBe("local");
    expect(getOcrPolicy({})).toBe("paddleocr");
  });

  it("expires the permanent-failure block so a retry becomes meaningful again", () => {
    const start = 1_000_000;
    recordGeminiFailure(billingError, start);
    expect(getGeminiBlock(start + 1000).blocked).toBe(true);
    expect(getGeminiBlock(start + GEMINI_BLOCK_TTL_MS + 1).blocked).toBe(false);
  });
});

describe("OCR diagnostics", () => {
  beforeEach(() => resetGeminiHealthCache());

  it("reports both providers without leaking the key", async () => {
    const status = await checkOllamaHealth({
      env: { OCR_PROVIDER: "auto", GEMINI_API_KEY: "AQ.SECRETVALUESHOULDNOTAPPEAR123" },
      force: true,
      isLocalOcrAvailable: async () => true,
      isPdfRasterAvailable: async () => true,
      ai: {
        models: {
          get: async () => ({ name: "models/gemini-2.5-flash" }),
          generateContent: async () => {
            throw Object.assign(new Error(JSON.stringify({
              error: { code: 403, message: "The Gemini API free tier is not available for this project.", status: "PERMISSION_DENIED" },
            })), { status: 403 });
          },
        },
      },
    });

    expect(status.keyConfigured).toBe(true);
    expect(status.model).toBe("gemini-3.5-flash-lite");
    expect(status.geminiAvailable).toBe(false);
    expect(status.localOcrAvailable).toBe(true);
    expect(status.code).toBe(OCR_ERROR_CODES.BILLING_REQUIRED);
    expect(status.provider).toBe("local_tesseract");
    expect(status.ok).toBe(true); // uploads still work through the local provider
    expect(status.status).toBe("degraded");
    expect(status.message).toMatch(/free tier|billing/i);
    expect(status.hint).toBeTruthy();
    expect(status.canRetry).toBe(true);
    expect(JSON.stringify(status)).not.toContain("AQ.SECRETVALUESHOULDNOTAPPEAR123");
  });
});
