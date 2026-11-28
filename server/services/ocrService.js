import { Ollama } from "ollama";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { extractFinancialDocument } from "./documentExtraction.js";
import { OcrConfigurationError, checkGeminiHealth, isGeminiConfigured } from "./geminiClient.js";
import { extractDocument, getGeminiBlock, getOcrPolicy } from "./ocrPipeline.js";
import { isLocalOcrAvailable } from "./ocrProviders/localDocumentProvider.js";
import { isPdfRasterAvailable } from "./ocrProviders/pdfRaster.js";
import { checkPaddleOcrHealth } from "./ocrProviders/paddleOcrProvider.js";
import { validateFinancials } from "./financialValidation.js";
import { classifyDocumentTypeFromText, normalizeDocumentType } from "../../shared/documentTypes.js";
import { stateFromGstin } from "../../shared/gstStates.js";

const require = createRequire(import.meta.url);
let PDFParseClass = null;
try {
  const pdfModule = require("pdf-parse");
  PDFParseClass = pdfModule.PDFParse || pdfModule.default?.PDFParse || null;
} catch {
  // handled gracefully
}

// Configurable environment variables
export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen2.5vl:7b";
const INFERENCE_TIMEOUT_MS = 180000; // 3 minutes timeout for vision model

export const GSTIN_REGEX = /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * Health check to verify Ollama status and model availability
 */
export async function checkOllamaHealth(options = {}) {
  const env = options.env || process.env;
  const policy = getOcrPolicy(env);

  if (policy === "paddleocr") {
    const paddle = await (options.checkPaddleOcrHealth || checkPaddleOcrHealth)({ env });
    return {
      ok: paddle.ok,
      status: paddle.status,
      provider: paddle.provider,
      providerLabel: paddle.providerLabel,
      policy,
      configured: true,
      keyConfigured: false,
      model: paddle.model || "PP-OCR",
      paddleAvailable: paddle.ok,
      geminiAvailable: false,
      localAvailable: false,
      message: paddle.message,
      canRetry: !paddle.ok,
      checkedAt: new Date().toISOString(),
      label: paddle.ok ? "PaddleOCR Active (Free CPU)" : "PaddleOCR Service Offline",
    };
  }

  // Legacy Gemini/local health probe when OCR_PROVIDER is explicitly overridden
  const gemini = await checkGeminiHealth(options);

  // The local, no-billing path is always probed too: even when Google refuses
  // generation, Prava must still be able to read a document.
  const localOcrAvailable = await (options.isLocalOcrAvailable || isLocalOcrAvailable)();
  const localPdfTextAvailable = await (options.isPdfRasterAvailable || isPdfRasterAvailable)();
  const geminiAvailable = Boolean(gemini.configured && gemini.ok);
  const localAvailable = Boolean(localOcrAvailable || localPdfTextAvailable);
  // What an upload will actually use right now.
  const activeProvider = geminiAvailable
    ? "google_gemini"
    : localOcrAvailable
      ? "local_tesseract"
      : localPdfTextAvailable
        ? "local_pdf_text"
        : "none";
  const ok = policy === "gemini" ? geminiAvailable : geminiAvailable || localAvailable;
  const block = getGeminiBlock();
  const canRetry = !geminiAvailable && Boolean(gemini.code);

  const localNote = localAvailable
    ? "Local OCR (PDF text layer + Tesseract) will read the document instead, so uploads still work without billing."
    : "No local OCR provider is installed, so uploads cannot be read until Gemini works.";

  return {
    ok,
    status: geminiAvailable ? "ready" : localAvailable ? "degraded" : "unavailable",
    provider: activeProvider,
    providerLabel: geminiAvailable
      ? "Google Gemini"
      : localOcrAvailable
        ? "Local Tesseract OCR"
        : localPdfTextAvailable
          ? "Local PDF text"
          : "No OCR provider",
    policy,
    configured: Boolean(gemini.configured),
    keyConfigured: Boolean(gemini.keyConfigured),
    keyFingerprint: gemini.keyFingerprint || null,
    model: gemini.model,
    geminiAvailable,
    geminiStatus: gemini.status,
    localAvailable,
    localOcrAvailable,
    localPdfTextAvailable,
    code: gemini.code,
    message: geminiAvailable
      ? gemini.message
      : `${gemini.message} ${localAvailable ? localNote : ""}`.trim(),
    hint: geminiAvailable ? null : gemini.hint,
    canRetry,
    geminiBlockedUntil: block.blocked ? new Date(block.expiresAtMs).toISOString() : null,
    checkedAt: gemini.checkedAt,
    cached: gemini.cached,
    label: geminiAvailable ? "Gemini Document AI" : localAvailable ? "Local OCR active" : "OCR unavailable",
  };
}

export async function checkLocalOcrHealth() {
  const [tesseract, pdfText] = await Promise.all([isLocalOcrAvailable(), isPdfRasterAvailable()]);
  return { localOcrAvailable: tesseract, localPdfTextAvailable: pdfText, available: tesseract || pdfText };
}

/**
 * Optional, opt-in local vision model. Only used when OCR_PROVIDER=ollama;
 * it requires a running Ollama install and is never part of the default path.
 */
export async function checkOllamaVisionHealth() {
  const cleanUrl = OLLAMA_BASE_URL.replace(/\/$/, "");
  try {
    const res = await fetch(`${cleanUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) {
      return {
        ok: false,
        status: "offline",
        label: "Autonomous OCR",
        message: "Ollama offline. Deterministic OCR engine active.",
      };
    }
    const data = await res.json();
    const models = (data.models || []).map(m => m.name || m.model);
    const targetBase = OLLAMA_MODEL.split(":")[0];
    const isModelInstalled = models.some(m => m === OLLAMA_MODEL || m.startsWith(`${targetBase}:`));

    if (!isModelInstalled) {
      return {
        ok: false,
        status: "model_missing",
        label: "Autonomous OCR",
        availableModels: models,
        message: `Ollama is running, but ${OLLAMA_MODEL} is not installed.`,
      };
    }

    return {
      ok: true,
      status: "ready",
      model: OLLAMA_MODEL,
      label: "Qwen2.5-VL-7B Local",
      availableModels: models,
      message: `Ollama is connected with ${OLLAMA_MODEL}.`,
    };
  } catch (err) {
    return {
      ok: false,
      status: "offline",
      label: "Autonomous OCR",
      message: "Deterministic OCR engine active.",
    };
  }
}

/**
 * Renders a PDF buffer into base64 PNG images using Python pypdfium2
 */
export async function renderPdfToImages(pdfBuffer, maxPages = 4) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.resolve(process.cwd(), "server", "pdfToImages.py");
    const py = spawn("python", [scriptPath], { stdio: ["pipe", "pipe", "pipe"] });

    let stdout = "";
    let stderr = "";

    py.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    py.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    py.on("close", (code) => {
      if (code !== 0) {
        return reject(new Error(`PDF rendering process failed (code ${code}): ${stderr || "Unknown error"}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        if (!parsed.success) {
          return reject(new Error(parsed.error || "Failed to render PDF pages"));
        }
        resolve(parsed.images || []);
      } catch (err) {
        reject(new Error(`Failed to parse PDF renderer output: ${err.message}`));
      }
    });

    py.on("error", (err) => {
      reject(new Error(`Could not spawn Python for PDF rendering: ${err.message}`));
    });

    py.stdin.write(pdfBuffer);
    py.stdin.end();
  });
}

/**
 * Legacy validation shape kept for callers that expect `warnings`/`errors`.
 * The arithmetic itself is delegated to the exact-decimal validator so no
 * financial value is ever compared with floating-point maths.
 */
export function validateFinancialCalculations(extracted) {
  const source = extracted || {};
  const amounts = source.amounts || {};
  const vendor = source.vendor || {};
  const invoice = source.invoice || {};
  const buyer = source.buyer || {};
  const items = Array.isArray(source.items)
    ? source.items
    : Array.isArray(source.line_items)
      ? source.line_items
      : [];

  const normalized = {
    amounts: {
      subtotal: amounts.subtotal,
      discount: amounts.discount,
      taxable_value: amounts.taxable_value ?? amounts.taxable_amount,
      cgst: amounts.cgst,
      sgst: amounts.sgst,
      igst: amounts.igst,
      cess: amounts.cess,
      other_charges: amounts.other_charges,
      round_off: amounts.round_off,
      total_tax: amounts.total_tax,
      grand_total: amounts.grand_total ?? amounts.total_amount,
      amount_paid: amounts.amount_paid,
      balance_due: amounts.balance_due,
    },
    line_items: items.map(item => ({ ...item, line_total: item.line_total ?? item.amount })),
  };

  const validation = validateFinancials(normalized);

  const warnings = [...validation.discrepancies];
  const errors = [];

  if (!vendor.name || !String(vendor.name).trim()) {
    warnings.push("Vendor name was not detected on the invoice.");
  }
  if (!invoice.number || !String(invoice.number).trim()) {
    warnings.push("Invoice number was not detected.");
  }
  if (!invoice.date) {
    warnings.push("Invoice date was not detected.");
  }
  if (validation.extracted.grandTotalMinor === null) {
    errors.push("Document total amount is missing.");
  }

  const fieldConfidence = {
    vendorName: {
      value: vendor.name || null,
      confidence: vendor.name ? "medium" : "missing",
      verified: false,
    },
    buyerName: {
      value: buyer.name || null,
      confidence: buyer.name ? "medium" : "missing",
      verified: false,
    },
    gstin: {
      value: vendor.gstin || null,
      confidence: vendor.gstin ? "medium" : "missing",
      verified: false,
    },
    invoiceNumber: {
      value: invoice.number || null,
      confidence: invoice.number ? "medium" : "missing",
      verified: false,
    },
    invoiceDate: {
      value: invoice.date || null,
      confidence: invoice.date ? "medium" : "missing",
      verified: false,
    },
    taxableValue: {
      value: validation.extracted.taxableValueMinor,
      confidence: validation.extracted.taxableValueMinor === null ? "missing" : "medium",
      verified: false,
    },
    total: {
      value: validation.extracted.grandTotalMinor,
      confidence: validation.extracted.grandTotalMinor === null ? "missing" : "medium",
      verified: false,
    },
    taxComponents: {
      cgst: validation.extracted.cgstMinor,
      sgst: validation.extracted.sgstMinor,
      igst: validation.extracted.igstMinor,
      confidence: validation.calculated.totalTaxMinor > 0 ? "medium" : "missing",
      verified: false,
    },
    lineItems: {
      count: items.length,
      confidence: items.length > 0 ? "medium" : "missing",
      verified: false,
    },
  };

  return {
    isValid: errors.length === 0 && warnings.length === 0,
    hasErrors: errors.length > 0,
    errors,
    warnings,
    calculations: {
      computedItemsTaxableTotal: validation.calculated.itemsTaxableMinor / 100,
      computedTotalTax: validation.calculated.totalTaxMinor / 100,
      expectedGrandTotal: validation.calculated.grandTotalMinor === null
        ? null
        : validation.calculated.grandTotalMinor / 100,
    },
    fieldConfidence,
  };
}

/**
 * Formulates the extraction prompt according to Phase 6 requirements
 */
function buildExtractionPrompt() {
  return `You are an expert tax accountant and OCR extraction engine for Indian GST and commercial invoices.
Analyze this document image thoroughly, automatically determine the document type (invoice, credit note, debit note, bill of supply, receipt), and extract all information into strict JSON format with this exact schema:

{
  "document_type": "invoice",
  "document_subtype": null,
  "original_invoice_ref": {
    "number": null,
    "date": null
  },
  "note_reason": null,
  "vendor": {
    "name": null,
    "gstin": null,
    "address": null
  },
  "invoice": {
    "number": null,
    "date": null,
    "due_date": null
  },
  "buyer": {
    "name": null,
    "gstin": null,
    "address": null
  },
  "amounts": {
    "subtotal": null,
    "discount": null,
    "taxable_amount": null,
    "cgst": null,
    "sgst": null,
    "igst": null,
    "total_tax": null,
    "total_amount": null
  },
  "items": [
    {
      "description": null,
      "hsn_sac": null,
      "quantity": null,
      "unit": null,
      "rate": null,
      "tax_rate": null,
      "tax_amount": null,
      "amount": null
    }
  ]
}

STRICT EXTRACTION RULES:
1. Return ONLY the raw JSON object matching the exact structure above. No markdown code blocks, no explanation.
2. Determine "document_type" accurately:
   - "credit_note": if titled Credit Note, Section 34 Credit Memo, or credit adjustment.
   - "debit_note": if titled Debit Note or debit memo.
   - "bill": if titled Bill of Supply (under Section 31(3)(c)), Utility Bill, Expense Bill, or Cash Bill.
   - "receipt": if titled Payment Receipt, Cash Receipt, or Voucher.
   - "invoice": for Tax Invoice, Commercial Invoice, or Proforma Invoice.
3. If document is a credit note or debit note, extract the original invoice reference number & date into "original_invoice_ref".
4. Use null when information is not visible or cannot be determined.
5. NEVER invent, hallucinate, or guess values.
6. All amount and numeric fields MUST be numbers (e.g. 50000 or 50000.00) or null, NEVER strings with currency symbols.
7. Extract every line item in the items array with its description, HSN/SAC, quantity, unit, rate, and amount.
8. The invoice date should be normalized to YYYY-MM-DD or DD-MM-YYYY format as printed.`;
}

/**
 * Gemini extraction. Delegates to the shared pipeline so page selection,
 * schema validation and decimal checks are identical everywhere.
 */
export async function extractInvoiceWithGemini(bytes, mimeType, originalName = "", business = null, options = {}) {
  if (!isGeminiConfigured() && !options.deps?.generate) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Set it in the environment before uploading documents for extraction.",
    );
  }
  return extractFinancialDocument({
    bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
    mimeType,
    originalName,
    documentTypeHint: options.documentTypeHint ?? null,
    business,
    deps: options.deps || {},
  });
}

/**
 * Main Service: Extracts invoice data using locally running Ollama Qwen2.5-VL-7B
 * or Cloud Gemini Vision, followed by deterministic financial validation in JavaScript.
 */
export async function extractInvoiceWithQwen(bytes, mimeType, originalName = "", business = null, options = {}) {
  // Provider selection lives in the pipeline: Gemini when the project is
  // entitled, otherwise the local PDF-text / Tesseract reader. A permanent 403
  // is never retried on every upload.
  if (getOcrPolicy() === "ollama") {
    return await extractInvoiceWithOllama(bytes, mimeType, originalName, business);
  }

  return extractDocument({
    bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []),
    mimeType,
    originalName,
    documentTypeHint: options.documentTypeHint ?? null,
    business,
    deps: options.deps || {},
  });
}

/**
 * Optional local vision model (Ollama). Off by default: only reachable with
 * OCR_PROVIDER=ollama. Failing here is an explicit error, never a fake result.
 */
export async function extractInvoiceWithOllama(bytes, mimeType, originalName = "", business = null) {
  const health = await checkOllamaVisionHealth();
  if (!health.ok) {
    throw new OcrConfigurationError(
      `The local Ollama vision model is unavailable: ${health.message}`,
      { code: "ocr_local_unavailable", hint: "Start Ollama and install the configured model, or set OCR_PROVIDER=auto." },
    );
  }

  if (!bytes || bytes.length === 0) {
    throw new Error("Invalid document: file content is empty.");
  }

  // Step 2: Prepare images for Qwen2.5-VL
  let imageBuffers = [];

  if (mimeType === "application/pdf" || originalName.toLowerCase().endsWith(".pdf")) {
    try {
      const renderedB64List = await renderPdfToImages(bytes);
      if (renderedB64List.length > 0) {
        imageBuffers = renderedB64List.map(b64 => Buffer.from(b64, "base64"));
      }
    } catch (err) {
      console.warn("[OCRService] PDF rendering warning:", err.message);
      // If PDF rendering had an issue, check if it's a corrupt PDF
      if (err.message.includes("PDF") || err.message.includes("code")) {
        throw new Error(`PDF processing error: The file "${originalName}" could not be rendered. It may be corrupt or encrypted.`);
      }
    }
  } else if (["image/jpeg", "image/png", "image/webp"].includes(mimeType) || /\.(png|jpe?g|webp)$/i.test(originalName)) {
    imageBuffers = [bytes];
  } else {
    throw new Error(`Unsupported file type: ${mimeType || originalName}. Please upload a PDF, PNG, JPG, or WebP invoice.`);
  }

  if (imageBuffers.length === 0) {
    throw new Error(`Could not extract any processable image pages from "${originalName}".`);
  }

  // Step 3: Invoke Ollama Qwen2.5-VL
  const ollama = new Ollama({ host: OLLAMA_BASE_URL });
  const prompt = buildExtractionPrompt();

  let response;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), INFERENCE_TIMEOUT_MS);

    // Limit to first 3 pages if long PDF
    const imagesToSend = imageBuffers.slice(0, 3);

    response = await ollama.chat({
      model: OLLAMA_MODEL,
      messages: [
        {
          role: "user",
          content: prompt,
          images: imagesToSend,
        },
      ],
      format: "json",
      stream: false,
    });

    clearTimeout(timeout);
  } catch (err) {
    if (err.name === "AbortError" || err.message?.includes("abort")) {
      throw new Error(`Model extraction timed out after ${INFERENCE_TIMEOUT_MS / 1000} seconds. The document might be too large or the GPU is under heavy load.`);
    }
    if (err.code === "ECONNREFUSED" || err.message?.includes("ECONNREFUSED")) {
      throw new Error("Ollama is not running. Please start Ollama and make sure qwen2.5vl:7b is installed.");
    }
    throw new Error(`Ollama model inference failed: ${err.message}`);
  }

  const rawContent = response?.message?.content;
  if (!rawContent || typeof rawContent !== "string") {
    throw new Error("Qwen2.5-VL model returned an empty response.");
  }

  // Step 4: Parse JSON
  let structuredData;
  try {
    let cleanJson = rawContent.trim();
    if (cleanJson.startsWith("```")) {
      cleanJson = cleanJson.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    }
    structuredData = JSON.parse(cleanJson);
  } catch (err) {
    console.error("[OCRService] Malformed JSON from model:", rawContent);
    throw new Error(`Model returned malformed JSON: ${err.message}. Raw output could not be parsed.`);
  }

  // Ensure default structures
  structuredData.vendor = structuredData.vendor || { name: null, gstin: null, address: null };
  structuredData.invoice = structuredData.invoice || { number: null, date: null, due_date: null };
  structuredData.buyer = structuredData.buyer || { name: null, gstin: null, address: null };
  structuredData.amounts = structuredData.amounts || {
    subtotal: null,
    discount: null,
    taxable_amount: null,
    cgst: null,
    sgst: null,
    igst: null,
    total_tax: null,
    total_amount: null,
  };
  structuredData.items = Array.isArray(structuredData.items) ? structuredData.items : [];

  // Step 5: Deterministic Financial Validation
  const validation = validateFinancialCalculations(structuredData);

  // Step 5b: Classify the document from its own wording. A document is never
  // treated as an invoice just because it contains financial figures.
  const detectedDocumentType =
    normalizeDocumentType(structuredData.document_type) ||
    classifyDocumentTypeFromText(rawContent, originalName) ||
    "other";

  // Step 6: Determine Direction (Sales vs Purchase) relative to current business
  let invoiceType = "purchase";
  const bizGstin = business?.gstin?.toUpperCase().trim() || "";
  const bizName = business?.name?.toUpperCase().trim() || "";

  const vendorName = (structuredData.vendor.name || "").toUpperCase();
  const buyerName = (structuredData.buyer.name || "").toUpperCase();
  const vendorGstin = (structuredData.vendor.gstin || "").toUpperCase();
  const buyerGstin = (structuredData.buyer.gstin || "").toUpperCase();

  if (bizGstin && buyerGstin && bizGstin === buyerGstin) {
    invoiceType = "purchase";
  } else if (bizGstin && vendorGstin && bizGstin === vendorGstin) {
    invoiceType = "sales";
  } else if (bizName && buyerName.includes(bizName)) {
    invoiceType = "purchase";
  } else if (bizName && vendorName.includes(bizName)) {
    invoiceType = "sales";
  }

  // Step 7: Place of Supply — derived from the document, never hard-coded.
  const placeOfSupply =
    structuredData.place_of_supply ||
    stateFromGstin(buyerGstin) ||
    stateFromGstin(vendorGstin) ||
    null;

  return {
    ...structuredData,
    documentType: detectedDocumentType,
    isCreditNote: detectedDocumentType === "credit_note",
    isDebitNote: detectedDocumentType === "debit_note",
    isBillOfSupply: detectedDocumentType === "bill",
    invoiceType,
    placeOfSupply,
    validation,
    model: OLLAMA_MODEL,
    rawOutput: rawContent,
  };
}

export default {
  OLLAMA_BASE_URL,
  OLLAMA_MODEL,
  checkOllamaHealth,
  checkLocalOcrHealth,
  checkOllamaVisionHealth,
  renderPdfToImages,
  validateFinancialCalculations,
  extractInvoiceWithQwen,
  extractInvoiceWithOllama,
};
