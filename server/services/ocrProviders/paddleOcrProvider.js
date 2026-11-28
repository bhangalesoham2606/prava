import { validateFinancials } from "../financialValidation.js";
import { OcrProviderError, OCR_ERROR_CODES } from "../geminiClient.js";

export const PADDLE_OCR_PROVIDER = "paddleocr";

const DEFAULT_TIMEOUT_MS = Number(process.env.OCR_TIMEOUT_MS) || 90_000;

export function getPaddleOcrConfig(env = process.env) {
  const url = String(env.OCR_SERVICE_URL || "http://127.0.0.1:8001").trim().replace(/\/$/, "");
  const token = String(env.OCR_INTERNAL_TOKEN || "").trim();
  return { url, token, timeoutMs: Number(env.OCR_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS };
}

export async function checkPaddleOcrHealth(options = {}) {
  const env = options.env || process.env;
  const { url } = getPaddleOcrConfig(env);
  const fetchImpl = options.fetch || fetch;
  try {
    const res = await fetchImpl(`${url}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(4000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) {
      return {
        ok: false,
        available: false,
        status: "unavailable",
        provider: PADDLE_OCR_PROVIDER,
        providerLabel: "PaddleOCR (FastAPI)",
        url,
        message: `PaddleOCR service returned HTTP ${res.status}.`,
      };
    }
    return {
      ok: Boolean(body.ready),
      available: Boolean(body.ready),
      status: body.ready ? "ready" : body.status || "degraded",
      provider: PADDLE_OCR_PROVIDER,
      providerLabel: "PaddleOCR (FastAPI)",
      model: body.model || "PP-OCR",
      url,
      message: body.ready
        ? `PaddleOCR (${body.model || "CPU"}) is ready.`
        : body.error || "PaddleOCR model is initializing.",
    };
  } catch (err) {
    return {
      ok: false,
      available: false,
      status: "offline",
      provider: PADDLE_OCR_PROVIDER,
      providerLabel: "PaddleOCR (FastAPI)",
      url,
      message: `PaddleOCR service is unreachable at ${url}: ${err.message}`,
    };
  }
}

function mapConfidenceTierToLabel(tier) {
  if (tier === "high") return "high";
  if (tier === "medium") return "medium";
  return "low";
}

/**
 * Maps the Python FastAPI PaddleOCR payload into Prava's canonical flat extraction shape.
 */
export function normalizePaddleResponse(payload, { originalName = "", documentTypeHint = null } = {}) {
  if (!payload || payload.readable === false || !payload.extracted) {
    const reasons = payload?.validation?.discrepancies?.length
      ? payload.validation.discrepancies
      : ["No readable text could be extracted by PaddleOCR. Enter the values manually or upload a clearer copy."];
    return {
      provider: PADDLE_OCR_PROVIDER,
      providerLabel: "PaddleOCR (CPU)",
      model: payload?.model || "PP-OCR",
      extractionMode: "paddleocr_cpu",
      extractionComplete: false,
      pages: {
        pageCount: payload?.page_count ?? 1,
        pages: (payload?.pages || []).map(p => ({
          pageNumber: p.page_number,
          charCount: p.char_count ?? 0,
          hasText: Boolean(p.has_text),
          confidence: p.confidence ?? null,
        })),
        mode: "paddleocr_cpu",
        truncated: Boolean(payload?.truncated),
      },
      documentType: documentTypeHint || "other",
      vendorName: "",
      gstin: "",
      buyerName: "",
      buyerGstin: "",
      invoiceNumber: "",
      invoiceDate: "",
      dueDate: null,
      placeOfSupply: null,
      invoiceType: "unknown",
      taxableValue: null,
      cgst: null,
      sgst: null,
      igst: null,
      cess: null,
      totalTax: null,
      total: null,
      items: [],
      amounts: {},
      fieldConfidence: {},
      validation: payload?.validation || { status: "insufficient_data", checks: [], discrepancies: reasons },
      reviewReasons: reasons,
      confidenceBps: 1500,
      status: "needs_review",
      verification: {
        status: "unverified",
        reason: "No values were extracted automatically; manual entry and confirmation required.",
        verifiedByUserId: null,
        verifiedAt: null,
      },
      providerFallback: null,
    };
  }

  const ext = payload.extracted;
  const tax = ext.tax || {};
  const supplier = ext.supplier || {};
  const customer = ext.customer || {};
  const inv = ext.invoice || {};
  const val = payload.validation || { status: "insufficient_data", checks: [], discrepancies: [] };

  const finValidation = validateFinancials({
    amounts: {
      taxable_value: tax.taxable_amount,
      cgst: tax.cgst,
      sgst: tax.sgst,
      igst: tax.igst,
      cess: tax.cess,
      total_tax: tax.total_tax,
      grand_total: tax.grand_total,
    },
    line_items: ext.line_items || [],
  });

  const discrepancies = Array.from(new Set([...(val.discrepancies || []), ...(finValidation.discrepancies || [])]));
  const overallScore = Number(payload.overall_confidence || 0);
  const confidenceBps = Math.max(1000, Math.min(9900, Math.round(overallScore * 10000)));
  const fc = payload.field_confidence || {};

  const fieldConfidence = {
    vendorName: {
      value: supplier.name || null,
      confidence: mapConfidenceTierToLabel(fc.supplier_name?.tier),
      score: fc.supplier_name?.score ?? 0,
      verified: false,
    },
    gstin: {
      value: supplier.gstin || null,
      confidence: mapConfidenceTierToLabel(fc.supplier_gstin?.tier),
      score: fc.supplier_gstin?.score ?? 0,
      verified: false,
    },
    buyerName: {
      value: customer.name || null,
      confidence: mapConfidenceTierToLabel(fc.customer_name?.tier),
      score: fc.customer_name?.score ?? 0,
      verified: false,
    },
    invoiceNumber: {
      value: inv.number || null,
      confidence: mapConfidenceTierToLabel(fc.invoice_number?.tier),
      score: fc.invoice_number?.score ?? 0,
      verified: false,
    },
    invoiceDate: {
      value: inv.date || null,
      confidence: mapConfidenceTierToLabel(fc.invoice_date?.tier),
      score: fc.invoice_date?.score ?? 0,
      verified: false,
    },
    taxableValue: {
      value: tax.taxable_amount ?? null,
      confidence: mapConfidenceTierToLabel(fc.taxable_amount?.tier),
      score: fc.taxable_amount?.score ?? 0,
      verified: false,
    },
    total: {
      value: tax.grand_total ?? null,
      confidence: mapConfidenceTierToLabel(fc.grand_total?.tier),
      score: fc.grand_total?.score ?? 0,
      verified: false,
    },
  };

  const reviewReasons = [...discrepancies];
  if (val.missing_fields?.length) {
    reviewReasons.push(`Missing fields requiring verification: ${val.missing_fields.join(", ")}`);
  }

  return {
    provider: PADDLE_OCR_PROVIDER,
    providerLabel: "PaddleOCR (CPU)",
    model: payload.model || "PP-OCR",
    extractionMode: "paddleocr_cpu",
    extractionComplete: Boolean(inv.number && tax.grand_total),
    pages: {
      pageCount: payload.page_count ?? 1,
      pages: (payload.pages || []).map(p => ({
        pageNumber: p.page_number,
        charCount: p.char_count ?? 0,
        hasText: Boolean(p.has_text),
        confidence: p.confidence ?? null,
      })),
      mode: "paddleocr_cpu",
      truncated: Boolean(payload.truncated),
    },
    documentType: ext.document_type || documentTypeHint || "tax_invoice",
    isCreditNote: ext.document_type === "credit_note",
    isDebitNote: ext.document_type === "debit_note",
    isBillOfSupply: ext.document_type === "bill_of_supply",
    isReceipt: ext.document_type === "receipt",
    vendorName: supplier.name || "",
    gstin: supplier.gstin || "",
    vendorAddress: supplier.address || "",
    buyerName: customer.name || "",
    buyerGstin: customer.gstin || "",
    buyerAddress: customer.address || "",
    invoiceNumber: inv.number || "",
    invoiceDate: inv.date || "",
    dueDate: inv.due_date || null,
    placeOfSupply: inv.place_of_supply || null,
    paymentDetails: inv.payment_details || null,
    currency: "INR",
    invoiceType: "purchase",
    taxableValue: tax.taxable_amount ?? null,
    cgst: tax.cgst ?? "0.00",
    sgst: tax.sgst ?? "0.00",
    igst: tax.igst ?? "0.00",
    cess: tax.cess ?? "0.00",
    totalTax: tax.total_tax ?? null,
    total: tax.grand_total ?? null,
    items: (ext.line_items || []).map(item => ({
      description: item.description || "",
      hsn_sac: item.hsn_sac || null,
      quantity: Number(item.quantity ?? 1),
      unit: item.unit || "NOS",
      rate: Number(item.unit_price ?? 0),
      discount: Number(item.discount ?? 0),
      amount: Number(item.taxable_amount ?? 0),
    })),
    amounts: {
      taxable_value: tax.taxable_amount,
      cgst: tax.cgst,
      sgst: tax.sgst,
      igst: tax.igst,
      cess: tax.cess,
      total_tax: tax.total_tax,
      grand_total: tax.grand_total,
    },
    fieldConfidence,
    validation: {
      status: discrepancies.length ? "discrepancies" : val.status || "balanced",
      checks: val.checks || [],
      discrepancies,
    },
    reviewReasons,
    confidenceBps,
    // Always start as needs_review until human user approves extraction
    status: "needs_review",
    verification: {
      status: "unverified",
      reason: "Extracted by PaddleOCR. Review and approve fields before posting to final ledgers.",
      verifiedByUserId: null,
      verifiedAt: null,
    },
    rawText: payload.raw_text || "",
    processingMs: payload.processing_ms ?? null,
    providerFallback: null,
  };
}

/**
 * Send document bytes to the Python FastAPI PaddleOCR microservice with retry and auth token.
 */
export async function extractWithPaddleOcr({
  bytes,
  mimeType,
  originalName = "document",
  documentTypeHint = null,
  deps = {},
}) {
  const env = deps.env || process.env;
  const { url, token, timeoutMs } = getPaddleOcrConfig(env);
  const fetchImpl = deps.fetch || fetch;
  const maxAttempts = 2;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const form = new FormData();
      const blob = new Blob([bytes], { type: mimeType || "application/octet-stream" });
      form.append("file", blob, originalName);
      if (mimeType) form.append("mime_type", mimeType);

      const headers = {};
      if (token) headers["X-OCR-Token"] = token;

      const res = await fetchImpl(`${url}/v1/ocr/extract`, {
        method: "POST",
        headers,
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status >= 500 && attempt < maxAttempts) {
        lastError = new Error(`PaddleOCR service returned HTTP ${res.status}`);
        continue;
      }

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const detail = data?.detail || `PaddleOCR request failed with HTTP ${res.status}`;
        throw new OcrProviderError(detail, {
          code: res.status === 401 ? OCR_ERROR_CODES.KEY_REJECTED : OCR_ERROR_CODES.PROVIDER_FAILED,
          httpStatus: res.status,
        });
      }

      return normalizePaddleResponse(data, { originalName, documentTypeHint });
    } catch (err) {
      if (err instanceof OcrProviderError) throw err;
      lastError = err;
      if (attempt < maxAttempts) continue;
    }
  }

  throw new OcrProviderError(
    `PaddleOCR service is unavailable (${lastError?.message || "connection failed"}). Ensure the OCR service is running.`,
    { code: OCR_ERROR_CODES.PROVIDER_FAILED, httpStatus: 503 },
  );
}
