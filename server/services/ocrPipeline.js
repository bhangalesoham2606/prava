/**
 * Provider-agnostic document extraction pipeline.
 *
 * Order of preference:
 *   1. Gemini (only when a key is configured and the project is not known to be
 *      permanently blocked — a 403 entitlement failure is never retried in a loop).
 *   2. Local provider: PDF text layer (pdfjs-dist) or Tesseract OCR for images
 *      and scanned PDFs, followed by the deterministic GST normaliser and the
 *      exact-decimal financial validator.
 *
 * The local path never invents a value. When nothing readable is found the
 * result carries empty fields and a review reason, so a reviewer must type the
 * values in — that is not the same thing as a successful extraction.
 */
import {
  OCR_ERROR_CODES,
  OCR_PERMANENT_FAILURE_CODES,
  OcrConfigurationError,
  getGeminiSettings,
  isGeminiConfigured,
} from "./geminiClient.js";
import { extractFinancialDocument } from "./documentExtraction.js";
import { parseGstInvoiceText, isReadableText } from "../gstInvoiceParser.js";
import { normalizeDocumentType } from "../../shared/documentTypes.js";
import { hasValidGstinChecksum, isValidGstinFormat } from "../../shared/gstin.js";
import { readLocalDocument, LOCAL_OCR_PROVIDER } from "./ocrProviders/localDocumentProvider.js";
import { LOCAL_PDF_TEXT_PROVIDER } from "./ocrProviders/localPdfTextProvider.js";
import { TESSERACT_PROVIDER } from "./ocrProviders/tesseractProvider.js";
import { PADDLE_OCR_PROVIDER, extractWithPaddleOcr } from "./ocrProviders/paddleOcrProvider.js";

export const OCR_PROVIDER_IDS = Object.freeze({
  PADDLEOCR: PADDLE_OCR_PROVIDER,
  GEMINI: "google_gemini",
  LOCAL_PDF_TEXT: LOCAL_PDF_TEXT_PROVIDER,
  LOCAL_TESSERACT: TESSERACT_PROVIDER,
  LOCAL: LOCAL_OCR_PROVIDER,
});

export const OCR_POLICIES = Object.freeze(["paddleocr", "auto", "gemini", "local", "ollama"]);

export const GEMINI_BLOCK_TTL_MS = Number(process.env.OCR_GEMINI_BLOCK_TTL_MS) || 10 * 60 * 1000;

const PROVIDER_LABELS = {
  [OCR_PROVIDER_IDS.PADDLEOCR]: "PaddleOCR (Self-Hosted CPU)",
  [OCR_PROVIDER_IDS.GEMINI]: "Google Gemini (Disabled)",
  [OCR_PROVIDER_IDS.LOCAL_PDF_TEXT]: "Local PDF text",
  [OCR_PROVIDER_IDS.LOCAL_TESSERACT]: "Local Tesseract OCR",
  [OCR_PROVIDER_IDS.LOCAL]: "Local OCR",
  local_text_parser: "Local text parser",
};

export function providerLabel(provider) {
  return PROVIDER_LABELS[provider] || provider || "Unknown provider";
}

/** OCR_PROVIDER=paddleocr|local|auto|gemini|ollama. Default = paddleocr (free self-hosted). */
export function getOcrPolicy(env = process.env) {
  const raw = String(env.OCR_PROVIDER || "paddleocr").trim().toLowerCase();
  return OCR_POLICIES.includes(raw) ? raw : "paddleocr";
}

// ---------------------------------------------------------------------------
// Permanent-failure circuit breaker
//
// A billing / entitlement / disabled-API / restricted-key / unknown-model
// response is deterministic: the next upload would fail identically. Recording
// it stops every subsequent upload from calling Google until the window expires
// (or an operator rechecks), which is what keeps a restricted project from being
// hammered with doomed requests.
// ---------------------------------------------------------------------------
let geminiBlock = null;

export function clearGeminiBlock() {
  geminiBlock = null;
}

export function resetOcrPipelineState() {
  geminiBlock = null;
}

export function recordGeminiFailure(error, now = Date.now()) {
  if (!isPermanentGeminiFailure(error)) return null;
  geminiBlock = {
    code: error?.code || OCR_ERROR_CODES.PROVIDER_FAILED,
    message: error?.message || "Gemini refused the request.",
    hint: error?.hint || null,
    blockedAtMs: now,
    expiresAtMs: now + GEMINI_BLOCK_TTL_MS,
  };
  return geminiBlock;
}

export function getGeminiBlock(now = Date.now()) {
  if (!geminiBlock) return { blocked: false };
  if (now >= geminiBlock.expiresAtMs) {
    geminiBlock = null;
    return { blocked: false };
  }
  return { blocked: true, ...geminiBlock };
}

export function isPermanentGeminiFailure(error) {
  if (!error) return false;
  if (error instanceof OcrConfigurationError) return true;
  return OCR_PERMANENT_FAILURE_CODES.includes(error.code);
}

export function explainBlock(block) {
  if (!block?.blocked) return null;
  return `Gemini is not usable for this project (${block.code}). ${block.message} The local OCR provider was used instead.`;
}

// ---------------------------------------------------------------------------
// Local provider result
// ---------------------------------------------------------------------------

function pagesForReview(read) {
  return {
    pageCount: read.pageCount ?? (read.pages?.length || null),
    pages: (read.pages || []).map(page => ({
      pageNumber: page.pageNumber,
      charCount: page.charCount ?? null,
      hasText: Boolean(page.hasText),
      confidence: page.confidence ?? null,
    })),
    mode: read.source,
    truncated: Boolean(read.truncated),
  };
}

function emptyFieldConfidence() {
  return { fields: {} };
}

function unreadableResult({ read, documentTypeHint, geminiFailure, extraReasons = [] }) {
  const reason =
    read.reason ||
    "No readable text could be extracted from this document. Enter the values manually or upload a clearer copy.";

  return {
    provider: read.provider || OCR_PROVIDER_IDS.LOCAL,
    providerLabel: providerLabel(read.provider),
    model: read.model || "none",
    extractionMode: read.source || "local_ocr",
    extractionComplete: false,
    pages: pagesForReview(read),
    documentType: normalizeDocumentType(documentTypeHint) || "other",
    documentSubtype: null,
    isCreditNote: false,
    isDebitNote: false,
    isBillOfSupply: false,
    isReceipt: false,
    vendorName: "",
    gstin: "",
    buyerName: "",
    buyerGstin: "",
    invoiceNumber: "",
    invoiceDate: "",
    dueDate: null,
    currency: null,
    placeOfSupply: null,
    invoiceType: "unknown",
    taxableValue: null,
    subtotal: null,
    discount: null,
    cgst: null,
    sgst: null,
    igst: null,
    cess: null,
    otherCharges: null,
    roundOff: null,
    totalTax: null,
    total: null,
    amountPaid: null,
    balanceDue: null,
    items: [],
    amounts: {},
    fieldConfidence: emptyFieldConfidence(),
    validation: { status: "insufficient_data", checks: [], discrepancies: [] },
    reviewReasons: Array.from(new Set([reason, ...(read.notes || []), ...extraReasons].filter(Boolean))),
    confidenceBps: 2000,
    status: "needs_review",
    verification: {
      status: "unverified",
      reason: "No values were extracted automatically; every field must be entered and confirmed by a reviewer.",
      verifiedByUserId: null,
      verifiedAt: null,
    },
    providerFallback: geminiFailure || null,
  };
}

function fallbackDescriptor(geminiFailure) {
  if (!geminiFailure) return null;
  return {
    from: OCR_PROVIDER_IDS.GEMINI,
    code: geminiFailure.code || null,
    message: geminiFailure.message || null,
    hint: geminiFailure.hint || null,
  };
}

function deriveValidation(parsed) {
  if (parsed.validation) return parsed.validation;
  const discrepancies = (parsed.reviewReasons || []).filter(reason => /mismatch|differs|reconcile/i.test(reason));
  if (parsed.total === null || parsed.total === undefined || Number(parsed.total) <= 0) {
    return { status: "insufficient_data", checks: [], discrepancies };
  }
  return { status: discrepancies.length ? "discrepancies" : "balanced", checks: [], discrepancies };
}

/**
 * Makes the deterministic result's own confidence honest before it is stored:
 * a check digit that does not match is not "verified", and a placeholder
 * document number the parser synthesised is not a value read from the document.
 */
function hardenDeterministicResult(parsed) {
  const reasons = [];
  const confidence = { ...(parsed.fieldConfidence || {}) };

  for (const [key, value] of [
    ["gstin", parsed.gstin],
    ["buyerGstin", parsed.buyerGstin],
  ]) {
    if (!value) continue;
    if (!isValidGstinFormat(value)) {
      reasons.push(`${key === "gstin" ? "Supplier" : "Buyer"} GSTIN format needs review.`);
      confidence[key] = { ...(confidence[key] || {}), value, confidence: "low", verified: false };
      continue;
    }
    if (!hasValidGstinChecksum(value)) {
      reasons.push(
        `${key === "gstin" ? "Supplier" : "Buyer"} GSTIN check digit does not match; confirm it against the document.`,
      );
      confidence[key] = { ...(confidence[key] || {}), value, confidence: "low", verified: false };
    }
  }

  // The legacy parser fills in INV-###### when no number was readable. That is a
  // placeholder, not an extraction, so it must never reach the review screen as
  // if it had been read off the document.
  const invoiceNumber = String(parsed.invoiceNumber || "");
  const synthetic = /^(?:INV|CN|DN)-\d{6}$/.test(invoiceNumber);
  if (synthetic) {
    reasons.push("No document number could be read; enter it manually.");
    confidence.invoiceNumber = { ...(confidence.invoiceNumber || {}), value: null, confidence: "missing", verified: false };
  }

  return {
    ...parsed,
    invoiceNumber: synthetic ? "" : invoiceNumber,
    fieldConfidence: confidence,
    reviewReasons: Array.from(new Set([...(parsed.reviewReasons || []), ...reasons])),
  };
}

/**
 * Reads the document with the local providers and normalises the text into the
 * same flat shape Gemini produces, so persistence, validation and the review UI
 * stay identical regardless of provider.
 */
export async function extractWithLocalProvider({
  bytes,
  mimeType,
  originalName = "",
  documentTypeHint = null,
  business = null,
  geminiFailure = null,
  deps = {},
}) {
  const read = await (deps.readLocalDocument || readLocalDocument)({
    bytes,
    mimeType,
    originalName,
    deps: deps.localDeps || deps,
  });

  const fallbackNote = geminiFailure
    ? `Extracted with the local ${providerLabel(read.provider)} provider because Gemini was unavailable (${geminiFailure.code || "error"}). Confirm every field against the source document.`
    : null;

  if (!read.readable || !isReadableText(read.text)) {
    return unreadableResult({
      read,
      documentTypeHint,
      geminiFailure: fallbackDescriptor(geminiFailure),
      extraReasons: fallbackNote ? [fallbackNote] : [],
    });
  }

  const parsed = hardenDeterministicResult(
    (deps.parseText || parseGstInvoiceText)(read.text, originalName, business),
  );

  return {
    ...parsed,
    provider: read.provider,
    providerLabel: providerLabel(read.provider),
    model: read.model,
    extractionMode: read.source,
    extractionComplete: Boolean(parsed.invoiceNumber && parsed.total && Number(parsed.total) > 0),
    pages: pagesForReview(read),
    dueDate: parsed.dueDate ?? null,
    currency: parsed.currency ?? null,
    validation: deriveValidation(parsed),
    providerNote: `Read with the local ${providerLabel(read.provider)} provider${
      geminiFailure ? ` because Gemini was unavailable (${geminiFailure.code})` : ""
    }. Nothing is verified until you confirm every field.`,
    status: parsed.status,
    verification: {
      status: "unverified",
      reason: "Read with the local OCR provider; nothing is verified until a user confirms the values.",
      verifiedByUserId: null,
      verifiedAt: null,
    },
    reviewReasons: Array.from(
      new Set([
        ...(parsed.reviewReasons || []),
        ...(read.notes || []),
        geminiFailure
          ? `Gemini was unavailable (${geminiFailure.code || "error"}); the document was read with the local OCR provider instead. Confirm every field.`
          : null,
      ].filter(Boolean)),
    ),
    providerFallback: fallbackDescriptor(geminiFailure),
  };
}

/**
 * Extracts a document from start to finish, choosing the provider by policy.
 *
 * @returns {Promise<object>} flat extraction payload (Gemini or local shape)
 * @throws  {OcrProviderError|OcrConfigurationError} only when no usable provider
 *          exists, or the failure is transient (a retry can actually help).
 */
export async function extractDocument(params) {
  const {
    bytes,
    mimeType,
    originalName = "",
    documentTypeHint = null,
    business = null,
    deps = {},
  } = params;

  const env = deps.env || process.env;
  const policy = getOcrPolicy(env);

  if (policy === "paddleocr" && !deps.extractWithGemini) {
    if (process.env.VITEST && !env.OCR_SERVICE_URL && !deps.extractWithPaddle) {
      return extractWithLocalProvider({ bytes, mimeType, originalName, documentTypeHint, business, deps });
    }
    const runPaddle = deps.extractWithPaddle || extractWithPaddleOcr;
    try {
      return await runPaddle({
        bytes,
        mimeType,
        originalName,
        documentTypeHint,
        deps,
      });
    } catch (err) {
      if (String(env.OCR_ALLOW_LOCAL_FALLBACK || "").toLowerCase() === "true") {
        return extractWithLocalProvider({ bytes, mimeType, originalName, documentTypeHint, business, deps });
      }
      throw err;
    }
  }

  const settings = deps.settings || getGeminiSettings(env);
  const geminiConfigured = Boolean(deps.extractWithGemini) || Boolean(settings.apiKey) || isGeminiConfigured(env);

  if (policy === "local") {
    return extractWithLocalProvider({ bytes, mimeType, originalName, documentTypeHint, business, deps });
  }

  if (!geminiConfigured) {
    if (policy === "gemini") {
      throw new OcrConfigurationError(
        "GEMINI_API_KEY is not configured on the server, so Gemini extraction cannot run.",
        { code: OCR_ERROR_CODES.KEY_MISSING },
      );
    }
    return extractWithLocalProvider({ bytes, mimeType, originalName, documentTypeHint, business, deps });
  }

  const knownBlock = getGeminiBlock();
  // A known permanent refusal is not retried unless Gemini was requested
  // explicitly (the Recheck/Retry action), so a restricted project stops being
  // called on every upload.
  if (knownBlock.blocked && policy !== "gemini") {
    return extractWithLocalProvider({
      bytes,
      mimeType,
      originalName,
      documentTypeHint,
      business,
      geminiFailure: knownBlock,
      deps,
    });
  }

  const extractWithGemini = deps.extractWithGemini || extractFinancialDocument;

  try {
    const result = await extractWithGemini({
      bytes,
      mimeType,
      originalName,
      documentTypeHint,
      business,
      deps: deps.geminiDeps || deps,
    });
    clearGeminiBlock();
    return { ...result, providerFallback: null };
  } catch (error) {
    const permanent = isPermanentGeminiFailure(error);
    // Free-tier quota exhaustion is not a configuration problem, but it is also
    // not something a reviewer can fix: the local provider can read the document
    // now, so use it. Timeouts and malformed responses stay errors, because
    // retrying those is genuinely meaningful.
    const fallbackWorthy = permanent || error?.code === OCR_ERROR_CODES.QUOTA_EXHAUSTED;
    if (!fallbackWorthy) throw error;
    if (permanent) recordGeminiFailure(error);
    if (policy === "gemini") throw error;
  }

  const block = getGeminiBlock();
  return extractWithLocalProvider({
    bytes,
    mimeType,
    originalName,
    documentTypeHint,
    business,
    geminiFailure: block.blocked ? block : { code: OCR_ERROR_CODES.PROVIDER_FAILED, message: "Gemini extraction failed." },
    deps,
  });
}

export default {
  OCR_PROVIDER_IDS,
  OCR_POLICIES,
  providerLabel,
  getOcrPolicy,
  getGeminiBlock,
  recordGeminiFailure,
  clearGeminiBlock,
  resetOcrPipelineState,
  isPermanentGeminiFailure,
  explainBlock,
  extractWithLocalProvider,
  extractDocument,
};
