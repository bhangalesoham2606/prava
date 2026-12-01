/**
 * End-to-end document extraction pipeline.
 *
 * 1. Validate the upload and detect the real file type.
 * 2. Decide page by page whether a PDF has a text layer or is a scan.
 * 3. Send native text (all pages, in chunks) or the document itself to Gemini.
 * 4. Normalise the structured response, keeping printed values untouched.
 * 5. Validate the financials with exact decimal arithmetic.
 * 6. Attach field-level confidence and never auto-verify.
 */
import {
  classifyDocumentTypeFromText,
  documentTypeDirection,
  documentTypeFamily,
  isInvoiceLikeDocument,
  normalizeDocumentType,
} from "../../shared/documentTypes.js";
import { hasValidGstinChecksum, isValidGstinFormat, normalizeGstin } from "../../shared/gstin.js";
import { stateFromGstin } from "../../shared/gstStates.js";
import {
  EXTRACTION_RESPONSE_SCHEMA,
  EXTRACTION_SYSTEM_INSTRUCTION,
  buildExtractionUserPrompt,
} from "./extractionPrompt.js";
import {
  OcrConfigurationError,
  OcrProviderError,
  generateStructuredJson,
  getGeminiSettings,
} from "./geminiClient.js";
import { analysePdfDocument } from "./pdfDocument.js";
import {
  minorToDecimalString,
  parseDecimalScaled,
  toMinorUnits,
  validateFinancials,
} from "./financialValidation.js";

export const SUPPORTED_MIME_TYPES = Object.freeze([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export const TEXT_PAGES_PER_CALL = Number(process.env.OCR_TEXT_PAGES_PER_CALL) || 6;
export const MAX_TEXT_CALLS = Number(process.env.OCR_MAX_TEXT_CALLS) || 8;
const MAX_INLINE_BYTES = Number(process.env.OCR_MAX_INLINE_BYTES) || 14 * 1024 * 1024;
const TOTAL_TIME_BUDGET_MS = Number(process.env.OCR_TOTAL_TIMEOUT_MS) || 300000;

export class OcrValidationError extends Error {
  constructor(message, code = "ocr_invalid_input") {
    super(message);
    this.name = "OcrValidationError";
    this.code = code;
    this.statusCode = 400;
  }
}

const AMOUNT_KEYS = [
  "subtotal",
  "discount",
  "taxable_value",
  "cgst",
  "sgst",
  "igst",
  "cess",
  "other_charges",
  "round_off",
  "total_tax",
  "grand_total",
  "amount_paid",
  "balance_due",
];

const TOTAL_KEYS = new Set(["grand_total", "total_tax", "amount_paid", "balance_due", "round_off"]);

/** Older payloads used different amount keys; accept both spellings. */
const LEGACY_AMOUNT_KEYS = {
  taxable_value: ["taxable_amount", "taxableValue"],
  grand_total: ["total_amount", "totalAmount", "total"],
  total_tax: ["totalTax"],
  other_charges: ["otherCharges"],
  round_off: ["roundOff"],
  amount_paid: ["amountPaid"],
  balance_due: ["balanceDue"],
};

function decimalNumber(value, decimals) {
  const scaled = parseDecimalScaled(value, decimals);
  if (scaled === null) return null;
  return Number(scaled) / 10 ** decimals;
}

function money(value) {
  return decimalNumber(value, 2);
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return null;
}

function asText(value, max = 500) {
  if (value === undefined || value === null) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.slice(0, max);
}

/** Normalises a printed date to YYYY-MM-DD without shifting the day/month. */
export function normalizeDateString(value) {
  const text = asText(value, 40);
  if (!text) return null;

  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) {
    const [, year, month, day] = match;
    return buildIsoDate(year, month, day);
  }

  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (match) {
    let [, first, second, year] = match;
    year = year.length === 2 ? `20${year}` : year;
    const a = Number(first);
    const b = Number(second);
    // Indian documents are day-first; only invert when that is impossible.
    let day = a;
    let month = b;
    if (a > 12) {
      day = a;
      month = b;
    } else if (b > 12) {
      day = b;
      month = a;
    }
    return buildIsoDate(year, month, day);
  }

  match = text.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/);
  if (match) {
    const [, day, monthName, yearRaw] = match;
    const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
    const month = monthNumber(monthName);
    if (month) return buildIsoDate(year, month, day);
  }

  match = text.match(/^([A-Za-z]{3,9})[\s-](\d{1,2}),?[\s-]+(\d{2,4})$/);
  if (match) {
    const [, monthName, day, yearRaw] = match;
    const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
    const month = monthNumber(monthName);
    if (month) return buildIsoDate(year, month, day);
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getUTCFullYear();
    if (year >= 1990 && year <= 2100) {
      return `${year}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}-${String(parsed.getUTCDate()).padStart(2, "0")}`;
    }
  }
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthNumber(name) {
  const index = MONTHS.indexOf(String(name).toLowerCase().slice(0, 3));
  return index >= 0 ? index + 1 : null;
}

function buildIsoDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() + 1 !== m || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function normalizeLineItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .map(item => {
      if (!item || typeof item !== "object") return null;
      const description = asText(firstDefined(item.description, item.name, item.particulars, item.item), 300);
      const quantity = decimalNumber(firstDefined(item.quantity, item.qty), 4);
      const rate = money(firstDefined(item.rate, item.unit_price, item.price));
      const lineTotal = money(firstDefined(item.line_total, item.lineTotal, item.amount, item.total));
      const discount = money(item.discount);
      const taxRate = decimalNumber(firstDefined(item.tax_rate, item.taxRate, item.gst_rate, item.gstRate), 4);
      const taxAmount = money(firstDefined(item.tax_amount, item.taxAmount, item.gst_amount));
      const hsnSac = asText(firstDefined(item.hsn_sac, item.hsnSac, item.hsn), 20);
      const unit = asText(item.unit ?? item.uom, 20);

      const allEmpty = [description, quantity, rate, lineTotal, taxRate, taxAmount].every(value => value === null);
      if (allEmpty) return null;

      return {
        description,
        hsn_sac: hsnSac,
        quantity,
        unit,
        rate,
        discount,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        line_total: lineTotal,
      };
    })
    .filter(Boolean);
}

/**
 * Normalises whatever the model returned (including older payload shapes such
 * as `vendor`/`buyer`/`items`/`total_amount`) into the canonical structure.
 */
export function normalizeModelPayload(payload = {}, context = {}) {
  const source = payload && typeof payload === "object" ? payload : {};

  const supplierSource = source.supplier || source.vendor || {};
  const customerSource = source.customer || source.buyer || {};
  const amountsSource = source.amounts || {};
  const legacyInvoice = source.invoice || {};

  const supplier = {
    name: asText(firstDefined(supplierSource.name, supplierSource.vendor_name, source.vendor_name), 200),
    address: asText(firstDefined(supplierSource.address, supplierSource.vendor_address), 600),
    gstin: normalizeGstin(firstDefined(supplierSource.gstin, supplierSource.gst_number, source.gstin)),
    state: asText(supplierSource.state, 80),
    pan: asText(supplierSource.pan, 20),
  };
  const customer = {
    name: asText(firstDefined(customerSource.name, customerSource.buyer_name, source.buyer_name), 200),
    address: asText(firstDefined(customerSource.address, customerSource.buyer_address), 600),
    gstin: normalizeGstin(firstDefined(customerSource.gstin, customerSource.gst_number, source.buyer_gstin)),
    state: asText(customerSource.state, 80),
  };

  const amounts = {};
  for (const key of AMOUNT_KEYS) {
    const legacyKeys = LEGACY_AMOUNT_KEYS[key] || [];
    const raw = firstDefined(amountsSource[key], ...legacyKeys.map(alias => amountsSource[alias]));
    amounts[key] = money(raw);
  }

  const lineItems = normalizeLineItems(source.line_items ?? source.lineItems ?? source.items);

  const documentTypeFromModel = normalizeDocumentType(
    firstDefined(source.document_type, source.documentType, source.document_subtype),
  );
  const documentTypeFromText = classifyDocumentTypeFromText(
    context.documentText || context.text || "",
    context.originalName || "",
  );
  const documentType =
    documentTypeFromModel ||
    documentTypeFromText ||
    normalizeDocumentType(context.documentTypeHint) ||
    "other";

  const modelDeclaredType = Boolean(
    normalizeDocumentType(firstDefined(source.document_type, source.documentType)),
  );

  const uncertainFields = Array.isArray(source.uncertain_fields)
    ? source.uncertain_fields.map(value => String(value).toLowerCase().trim()).filter(Boolean)
    : Array.isArray(source.flagged_fields)
      ? source.flagged_fields.map(value => String(value).toLowerCase().trim()).filter(Boolean)
      : [];

  return {
    document: {
      document_type: documentType,
      document_subtype: asText(firstDefined(source.document_subtype, source.documentSubtype), 120),
      document_number: asText(
        firstDefined(source.document_number, source.documentNumber, source.invoice_number, legacyInvoice.number),
        120,
      ),
      document_date: normalizeDateString(
        firstDefined(source.document_date, source.documentDate, source.invoice_date, legacyInvoice.date),
      ),
      due_date: normalizeDateString(firstDefined(source.due_date, source.dueDate, legacyInvoice.due_date)),
      currency: normalizeCurrency(firstDefined(source.currency, amountsSource.currency)),
      place_of_supply: asText(firstDefined(source.place_of_supply, source.placeOfSupply), 96),
      original_document_number: asText(
        firstDefined(source.original_document_number, source.original_invoice_number, source.original_invoice_ref?.number),
        120,
      ),
      original_document_date: normalizeDateString(
        firstDefined(source.original_document_date, source.original_invoice_date, source.original_invoice_ref?.date),
      ),
      note_reason: asText(firstDefined(source.note_reason, source.credit_note_reason), 300),
    },
    supplier,
    customer,
    amounts,
    line_items: lineItems,
    page_numbers: Array.isArray(source.page_numbers)
      ? source.page_numbers.map(Number).filter(Number.isFinite)
      : [],
    uncertain_fields: uncertainFields,
    model_declared_type: modelDeclaredType,
    document_type_evidence: modelDeclaredType ? "model" : documentTypeFromText ? "text" : "hint",
  };
}

function normalizeCurrency(value) {
  const text = asText(value, 12);
  if (!text) return null;
  const upper = text.toUpperCase();
  const known = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"];
  if (known.includes(upper)) return upper;
  if (/₹|RS\.?|RUPEE/i.test(text)) return "INR";
  if (/\$/.test(text)) return "USD";
  if (/€/.test(text)) return "EUR";
  if (/£/.test(text)) return "GBP";
  return upper.length === 3 ? upper : null;
}

/**
 * Combines page-chunk extractions. Header fields keep their first value,
 * closing totals keep the last value, and line items are concatenated.
 */
export function mergeModelPayloads(payloads = []) {
  const valid = payloads.filter(payload => payload && typeof payload === "object");
  if (!valid.length) return {};
  if (valid.length === 1) return valid[0];

  const merged = {
    document_type: null,
    document_subtype: null,
    document_number: null,
    document_date: null,
    due_date: null,
    currency: null,
    place_of_supply: null,
    original_document_number: null,
    original_document_date: null,
    note_reason: null,
    supplier: {},
    customer: {},
    amounts: {},
    line_items: [],
    page_numbers: [],
    uncertain_fields: [],
  };

  const headerKeys = [
    "document_subtype",
    "document_number",
    "document_date",
    "due_date",
    "currency",
    "place_of_supply",
    "original_document_number",
    "original_document_date",
    "note_reason",
  ];

  for (const payload of valid) {
    if (!merged.document_type && payload.document_type && payload.document_type !== "other") {
      merged.document_type = payload.document_type;
    }
    for (const key of headerKeys) {
      if (merged[key] === null && payload[key] !== undefined && payload[key] !== null) {
        merged[key] = payload[key];
      }
    }
    for (const party of ["supplier", "customer"]) {
      const source = payload[party] || {};
      merged[party] = merged[party] || {};
      for (const [key, value] of Object.entries(source)) {
        if ((merged[party][key] === undefined || merged[party][key] === null || merged[party][key] === "") && value) {
          merged[party][key] = value;
        }
      }
    }
    for (const [key, value] of Object.entries(payload.amounts || {})) {
      if (value === undefined || value === null) continue;
      if (TOTAL_KEYS.has(key)) merged.amounts[key] = value;
      else if (merged.amounts[key] === undefined || merged.amounts[key] === null) merged.amounts[key] = value;
    }
    if (Array.isArray(payload.line_items)) merged.line_items.push(...payload.line_items);
    if (Array.isArray(payload.page_numbers)) merged.page_numbers.push(...payload.page_numbers);
    if (Array.isArray(payload.uncertain_fields)) merged.uncertain_fields.push(...payload.uncertain_fields);
  }

  if (!merged.document_type) merged.document_type = valid.find(p => p.document_type)?.document_type || "other";
  merged.page_numbers = Array.from(new Set(merged.page_numbers)).sort((a, b) => a - b);
  merged.uncertain_fields = Array.from(new Set(merged.uncertain_fields));
  return merged;
}

function detectImageMime(bytes) {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image/webp";
  }
  return null;
}

function assertSupportedInput(bytes, mimeType, originalName) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new OcrValidationError("The uploaded file is empty.", "ocr_empty_file");
  }
  const name = String(originalName || "").toLowerCase();
  const declared = String(mimeType || "").toLowerCase();
  const isPdf = declared === "application/pdf" || name.endsWith(".pdf") || bytes.subarray(0, 5).toString("latin1") === "%PDF-";

  if (isPdf) {
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
      throw new OcrValidationError("Invalid PDF format: the file is not a PDF document.", "ocr_invalid_pdf");
    }
    if (bytes.length > MAX_INLINE_BYTES) {
      throw new OcrValidationError(
        `The PDF is ${(bytes.length / (1024 * 1024)).toFixed(1)} MB, which exceeds the ${(MAX_INLINE_BYTES / (1024 * 1024)).toFixed(0)} MB extraction limit. Split it and upload the relevant pages.`,
        "ocr_file_too_large",
      );
    }
    return { kind: "pdf", mimeType: "application/pdf" };
  }

  const detected = detectImageMime(bytes);
  const imageMime = detected || (SUPPORTED_MIME_TYPES.includes(declared) ? declared : null);
  if (!imageMime || !SUPPORTED_MIME_TYPES.includes(imageMime)) {
    throw new OcrValidationError(
      `Unsupported file type: ${mimeType || originalName || "unknown"}. Upload a PDF, JPG, JPEG, PNG or WebP document.`,
      "ocr_unsupported_type",
    );
  }
  return { kind: "image", mimeType: imageMime };
}

function textPartsForPages(pages) {
  return pages
    .map(page => {
      const rotation = page.rotation && page.rotation % 360 !== 0 ? ` (page rotated ${page.rotation}°)` : "";
      return `--- Page ${page.pageNumber}${rotation} ---\n${page.text}`;
    })
    .join("\n\n");
}

function splitIntoChunks(pages, size) {
  const chunks = [];
  for (let index = 0; index < pages.length; index += size) {
    chunks.push(pages.slice(index, index + size));
  }
  return chunks;
}

const CRITICAL_FIELDS = ["documentType", "documentNumber", "documentDate", "supplierName", "grandTotal"];

function confidenceEntry({ key, value, uncertain, invalidFormat = false, contradicted = false, corroborated = false, note = null }) {
  if (value === null || value === undefined || value === "") {
    return {
      key,
      value: null,
      confidence: "missing",
      status: "missing",
      basis: "not_found",
      verified: false,
      note: note || "Not present or not readable on the document.",
    };
  }
  if (invalidFormat) {
    return {
      key,
      value,
      confidence: "low",
      status: "needs_verification",
      basis: "format_check",
      verified: false,
      note: note || "The value does not match the expected format.",
    };
  }
  if (uncertain) {
    return {
      key,
      value,
      confidence: "low",
      status: "needs_verification",
      basis: "model_flagged",
      verified: false,
      note: note || "The model could not read this value reliably.",
    };
  }
  if (contradicted) {
    return {
      key,
      value,
      confidence: "low",
      status: "needs_verification",
      basis: "arithmetic_check",
      verified: false,
      note: note || "The printed value does not reconcile with the other printed components.",
    };
  }
  if (corroborated) {
    return {
      key,
      value,
      confidence: "high",
      status: "supported",
      basis: "independent_check",
      verified: false,
      note: note || "Supported by an independent format or arithmetic check. Still requires user confirmation.",
    };
  }
  return {
    key,
    value,
    confidence: "medium",
    status: "needs_verification",
    basis: "document_value",
    verified: false,
    note: note || "Read from the document; confirm before approval.",
  };
}

function buildFieldConfidence({ structured, validation, uncertainFields }) {
  const uncertain = new Set(uncertainFields || []);
  const failedKeys = new Set(
    (validation.checks || []).filter(check => check.status === "fail").map(check => check.key),
  );

  const supplierGstinValidFormat = structured.supplier.gstin ? isValidGstinFormat(structured.supplier.gstin) : null;
  const supplierGstinChecksum = structured.supplier.gstin ? hasValidGstinChecksum(structured.supplier.gstin) : false;
  const customerGstinValidFormat = structured.customer.gstin ? isValidGstinFormat(structured.customer.gstin) : null;
  const customerGstinChecksum = structured.customer.gstin ? hasValidGstinChecksum(structured.customer.gstin) : false;

  const grandTotalCheck = (validation.checks || []).find(check => check.key === "grand_total");
  const totalTaxCheck = (validation.checks || []).find(check => check.key === "total_tax");
  const lineChecks = (validation.checks || []).filter(check => check.key.startsWith("line_"));

  const result = {
    documentType: confidenceEntry({
      key: "documentType",
      value: structured.document.document_type,
      uncertain: uncertain.has("document_type"),
      corroborated: structured.model_declared_type && structured.document.document_type !== "other",
      note: structured.model_declared_type
        ? "Stated by the document and confirmed by the extraction model."
        : "Inferred from the document wording; confirm the classification.",
    }),
    documentSubtype: confidenceEntry({
      key: "documentSubtype",
      value: structured.document.document_subtype,
      uncertain: uncertain.has("document_subtype"),
    }),
    documentNumber: confidenceEntry({
      key: "documentNumber",
      value: structured.document.document_number,
      uncertain: uncertain.has("document_number") || uncertain.has("invoice_number"),
    }),
    documentDate: confidenceEntry({
      key: "documentDate",
      value: structured.document.document_date,
      uncertain: uncertain.has("document_date") || uncertain.has("invoice_date"),
    }),
    dueDate: confidenceEntry({
      key: "dueDate",
      value: structured.document.due_date,
      uncertain: uncertain.has("due_date"),
    }),
    currency: confidenceEntry({
      key: "currency",
      value: structured.document.currency,
      uncertain: uncertain.has("currency"),
    }),
    placeOfSupply: confidenceEntry({
      key: "placeOfSupply",
      value: structured.document.place_of_supply,
      uncertain: uncertain.has("place_of_supply"),
    }),
    supplierName: confidenceEntry({
      key: "supplierName",
      value: structured.supplier.name,
      uncertain: uncertain.has("supplier_name") || uncertain.has("vendor_name"),
    }),
    supplierAddress: confidenceEntry({
      key: "supplierAddress",
      value: structured.supplier.address,
      uncertain: uncertain.has("supplier_address"),
    }),
    supplierGstin: confidenceEntry({
      key: "supplierGstin",
      value: structured.supplier.gstin,
      uncertain: uncertain.has("supplier_gstin") || uncertain.has("gstin"),
      invalidFormat: Boolean(structured.supplier.gstin && supplierGstinValidFormat === false),
      corroborated: supplierGstinChecksum,
      note: supplierGstinChecksum
        ? "GSTIN format and check digit are valid."
        : structured.supplier.gstin && supplierGstinValidFormat
          ? "GSTIN format looks right but the check digit does not match; confirm against the document."
          : undefined,
    }),
    customerName: confidenceEntry({
      key: "customerName",
      value: structured.customer.name,
      uncertain: uncertain.has("customer_name") || uncertain.has("buyer_name"),
    }),
    customerAddress: confidenceEntry({
      key: "customerAddress",
      value: structured.customer.address,
      uncertain: uncertain.has("customer_address"),
    }),
    customerGstin: confidenceEntry({
      key: "customerGstin",
      value: structured.customer.gstin,
      uncertain: uncertain.has("customer_gstin") || uncertain.has("buyer_gstin"),
      invalidFormat: Boolean(structured.customer.gstin && customerGstinValidFormat === false),
      corroborated: customerGstinChecksum,
    }),
    subtotal: confidenceEntry({
      key: "subtotal",
      value: structured.amounts.subtotal,
      uncertain: uncertain.has("subtotal"),
      contradicted: failedKeys.has("subtotal_vs_line_items"),
      corroborated: !failedKeys.has("subtotal_vs_line_items") && lineChecks.some(c => c.status === "pass"),
    }),
    discount: confidenceEntry({
      key: "discount",
      value: structured.amounts.discount,
      uncertain: uncertain.has("discount"),
    }),
    taxableValue: confidenceEntry({
      key: "taxableValue",
      value: structured.amounts.taxable_value,
      uncertain: uncertain.has("taxable_value"),
      contradicted: failedKeys.has("taxable_vs_subtotal"),
      corroborated: !failedKeys.has("taxable_vs_subtotal") && (validation.checks || []).some(c => c.key === "taxable_vs_subtotal" && c.status === "pass"),
    }),
    cgst: confidenceEntry({
      key: "cgst",
      value: structured.amounts.cgst,
      uncertain: uncertain.has("cgst"),
      corroborated: failedKeys.has("cgst_sgst_pair") === false && (validation.checks || []).some(c => c.key === "cgst_sgst_pair" && c.status === "pass"),
    }),
    sgst: confidenceEntry({
      key: "sgst",
      value: structured.amounts.sgst,
      uncertain: uncertain.has("sgst"),
      corroborated: failedKeys.has("cgst_sgst_pair") === false && (validation.checks || []).some(c => c.key === "cgst_sgst_pair" && c.status === "pass"),
    }),
    igst: confidenceEntry({
      key: "igst",
      value: structured.amounts.igst,
      uncertain: uncertain.has("igst"),
      corroborated: (validation.checks || []).some(c => c.key === "igst_exclusivity") === false && (structured.amounts.igst ?? 0) > 0,
    }),
    cess: confidenceEntry({
      key: "cess",
      value: structured.amounts.cess,
      uncertain: uncertain.has("cess"),
    }),
    otherCharges: confidenceEntry({
      key: "otherCharges",
      value: structured.amounts.other_charges,
      uncertain: uncertain.has("other_charges"),
    }),
    roundOff: confidenceEntry({
      key: "roundOff",
      value: structured.amounts.round_off,
      uncertain: uncertain.has("round_off"),
    }),
    totalTax: confidenceEntry({
      key: "totalTax",
      value: structured.amounts.total_tax,
      uncertain: uncertain.has("total_tax"),
      contradicted: totalTaxCheck?.status === "fail",
      corroborated: totalTaxCheck?.status === "pass",
    }),
    grandTotal: confidenceEntry({
      key: "grandTotal",
      value: structured.amounts.grand_total,
      uncertain: uncertain.has("grand_total"),
      contradicted: grandTotalCheck?.status === "fail",
      corroborated: grandTotalCheck?.status === "pass",
      note: grandTotalCheck?.status === "fail"
        ? "The printed total does not reconcile with the printed components."
        : undefined,
    }),
    amountPaid: confidenceEntry({
      key: "amountPaid",
      value: structured.amounts.amount_paid,
      uncertain: uncertain.has("amount_paid"),
    }),
    balanceDue: confidenceEntry({
      key: "balanceDue",
      value: structured.amounts.balance_due,
      uncertain: uncertain.has("balance_due"),
    }),
  };

  result.lineItems = {
    key: "lineItems",
    value: structured.line_items.length,
    count: structured.line_items.length,
    confidence: structured.line_items.length === 0
      ? "missing"
      : lineChecks.some(check => check.status === "fail")
        ? "low"
        : lineChecks.length > 0
          ? "high"
          : "medium",
    status: structured.line_items.length === 0 ? "missing" : "needs_verification",
    basis: lineChecks.length > 0 ? "arithmetic_check" : "document_value",
    verified: false,
    note:
      structured.line_items.length === 0
        ? "No line items were readable on the document."
        : lineChecks.some(check => check.status === "fail")
          ? "At least one line item does not reconcile with quantity × rate."
          : "Line items were extracted and reconcile with the printed values.",
  };

  return { fields: result, supplierGstinValid: supplierGstinChecksum, customerGstinValid: customerGstinChecksum };
}

function inferDirection({ documentType, supplier, customer, business }) {
  const implied = documentTypeDirection(documentType);
  if (implied) return implied;

  const bizGstin = normalizeGstin(business?.gstin) || "";
  const supplierGstin = normalizeGstin(supplier.gstin) || "";
  const customerGstin = normalizeGstin(customer.gstin) || "";

  if (bizGstin && customerGstin && bizGstin === customerGstin) return "purchase";
  if (bizGstin && supplierGstin && bizGstin === supplierGstin) return "sales";

  const bizName = String(business?.name || "").trim().toUpperCase();
  const supplierName = String(supplier.name || "").trim().toUpperCase();
  const customerName = String(customer.name || "").trim().toUpperCase();
  if (bizName && customerName && (customerName.includes(bizName) || bizName.includes(customerName))) return "purchase";
  if (bizName && supplierName && (supplierName.includes(bizName) || bizName.includes(supplierName))) return "sales";

  if (["receipt", "bill", "utility_bill"].includes(documentType)) return "purchase";
  if (["credit_note", "debit_note"].includes(documentType)) return "purchase";
  if (isInvoiceLikeDocument(documentType)) return "unknown";
  return "unknown";
}

function buildFlatResult({ structured, validation, fieldConfidenceBundle, providerInfo, business, pageMeta, extraReasons }) {
  const amounts = structured.amounts;
  const confidenceFields = fieldConfidenceBundle.fields;

  let placeOfSupply = structured.document.place_of_supply || null;
  if (!placeOfSupply) {
    placeOfSupply =
      stateFromGstin(structured.customer.gstin) ||
      stateFromGstin(structured.supplier.gstin) ||
      null;
  }

  const invoiceType = inferDirection({
    documentType: structured.document.document_type,
    supplier: structured.supplier,
    customer: structured.customer,
    business,
  });

  const reviewReasons = [...(extraReasons || [])];

  for (const check of validation.checks || []) {
    if (check.status === "fail" || check.status === "warn") reviewReasons.push(check.message);
  }

  if (!structured.supplier.name) reviewReasons.push("Supplier or vendor name was not detected on the document.");
  if (!structured.document.document_number) reviewReasons.push("Document number was not found.");
  if (!structured.document.document_date) reviewReasons.push("Document date needs review.");
  if (amounts.grand_total === null) reviewReasons.push("The document total could not be determined.");
  if (amounts.taxable_value === null && amounts.subtotal === null && structured.line_items.length === 0) {
    reviewReasons.push("Taxable value could not be determined from the document.");
  }
  if (structured.document.document_type === "other") {
    reviewReasons.push("The document type could not be confirmed; select the correct type before approval.");
  }
  if (structured.supplier.gstin && !isValidGstinFormat(structured.supplier.gstin)) {
    reviewReasons.push("Supplier GSTIN format needs review.");
  }
  if (structured.supplier.gstin && isValidGstinFormat(structured.supplier.gstin) && !fieldConfidenceBundle.supplierGstinValid) {
    reviewReasons.push("Supplier GSTIN check digit does not match; confirm the GSTIN against the document.");
  }
  if (structured.customer.gstin && !fieldConfidenceBundle.customerGstinValid) {
    reviewReasons.push("Buyer GSTIN format or check digit is invalid; confirm it against the document.");
  }
  if (invoiceType === "unknown") {
    reviewReasons.push("Document direction (sales vs purchase) needs review before accounting categorisation.");
  }

  const lowConfidenceFields = Object.values(confidenceFields).filter(
    field => field && field.confidence === "low" && !["documentType"].includes(field.key),
  );
  if (lowConfidenceFields.length) {
    reviewReasons.push(
      `${lowConfidenceFields.length} field${lowConfidenceFields.length === 1 ? " needs" : "s need"} manual verification: ${lowConfidenceFields.map(field => field.key).join(", ")}.`,
    );
  }

  const missingCritical = CRITICAL_FIELDS.filter(key => confidenceFields[key]?.confidence === "missing");
  if (missingCritical.length) {
    reviewReasons.push(`Critical fields are missing: ${missingCritical.join(", ")}.`);
  }

  const uniqueReasons = Array.from(new Set(reviewReasons.filter(Boolean)));

  let confidenceBps = 6000;
  if (validation.status === "balanced") confidenceBps += 2200;
  else if (validation.status === "insufficient_data") confidenceBps += 500;
  if (!missingCritical.length) confidenceBps += 700;
  confidenceBps -= 500 * lowConfidenceFields.length;
  confidenceBps = Math.max(2000, Math.min(9500, confidenceBps));

  const toDecimal = (minor) => minorToDecimalString(minor);

  return {
    provider: providerInfo.provider,
    model: providerInfo.model,
    extractionMode: providerInfo.mode,
    pages: pageMeta,
    documentType: structured.document.document_type,
    documentFamily: documentTypeFamily(structured.document.document_type),
    documentSubtype: structured.document.document_subtype,
    isCreditNote: structured.document.document_type === "credit_note",
    isDebitNote: structured.document.document_type === "debit_note",
    isBillOfSupply: structured.document.document_type === "bill",
    isReceipt: structured.document.document_type === "receipt",
    originalInvoiceNumber: structured.document.original_document_number,
    originalInvoiceDate: structured.document.original_document_date,
    creditNoteReason: structured.document.note_reason,
    vendorName: structured.supplier.name || "",
    vendorAddress: structured.supplier.address,
    gstin: structured.supplier.gstin || "",
    buyerName: structured.customer.name || "",
    buyerAddress: structured.customer.address,
    buyerGstin: structured.customer.gstin || "",
    invoiceNumber: structured.document.document_number || "",
    invoiceDate: structured.document.document_date || "",
    dueDate: structured.document.due_date,
    currency: structured.document.currency,
    placeOfSupply,
    invoiceType,
    taxableValue: toDecimal(toMinorUnits(amounts.taxable_value ?? amounts.subtotal)),
    subtotal: toDecimal(toMinorUnits(amounts.subtotal)),
    discount: toDecimal(toMinorUnits(amounts.discount)),
    cgst: toDecimal(toMinorUnits(amounts.cgst)),
    sgst: toDecimal(toMinorUnits(amounts.sgst)),
    igst: toDecimal(toMinorUnits(amounts.igst)),
    cess: toDecimal(toMinorUnits(amounts.cess)),
    otherCharges: toDecimal(toMinorUnits(amounts.other_charges)),
    roundOff: toDecimal(toMinorUnits(amounts.round_off)),
    totalTax: toDecimal(toMinorUnits(amounts.total_tax)),
    total: toDecimal(toMinorUnits(amounts.grand_total)),
    amountPaid: toDecimal(toMinorUnits(amounts.amount_paid)),
    balanceDue: toDecimal(toMinorUnits(amounts.balance_due)),
    items: structured.line_items.map(item => ({
      description: item.description || "",
      hsn_sac: item.hsn_sac,
      quantity: item.quantity,
      unit: item.unit,
      rate: item.rate,
      discount: item.discount,
      tax_rate: item.tax_rate,
      tax_amount: item.tax_amount,
      amount: item.line_total,
    })),
    amounts: structured.amounts,
    fieldConfidence: {
      fields: confidenceFields,
      supplierGstinValid: fieldConfidenceBundle.supplierGstinValid,
      customerGstinValid: fieldConfidenceBundle.customerGstinValid,
    },
    validation,
    structured,
    reviewReasons: uniqueReasons,
    confidenceBps,
    verification: {
      status: "unverified",
      reason: "Extraction succeeded, but nothing is verified until a user confirms the values.",
      verifiedByUserId: null,
      verifiedAt: null,
    },
  };
}

/**
 * Extracts a financial document with Gemini.
 *
 * @param {object} params
 * @param {Buffer} params.bytes
 * @param {string} params.mimeType
 * @param {string} [params.originalName]
 * @param {string|null} [params.documentTypeHint] Normalised hint from the user.
 * @param {object|null} [params.business] Workspace { name, gstin } for direction.
 * @param {object} [params.deps] Injectable dependencies for tests.
 */
export async function extractFinancialDocument({
  bytes,
  mimeType,
  originalName = "",
  documentTypeHint = null,
  business = null,
  deps = {},
}) {
  const generate = deps.generate || generateStructuredJson;
  const analysePdf = deps.analysePdf || analysePdfDocument;
  const settings = deps.settings || getGeminiSettings();
  const startedAt = Date.now();

  const input = assertSupportedInput(bytes, mimeType, originalName);
  const hint = normalizeDocumentType(documentTypeHint);

  const extraReasons = [];
  let pageMeta = { pageCount: input.kind === "image" ? 1 : null, pages: [], mode: "image" };
  let documentText = "";
  let mode = input.kind === "image" ? "image" : "pdf_text";
  let responses = [];

  let pdfAnalysis = null;
  if (input.kind === "pdf") {
    const analysis = await analysePdf(bytes);
    pdfAnalysis = analysis;
    pageMeta = {
      pageCount: analysis.pageCount,
      pages: analysis.pages.map(page => ({
        pageNumber: page.pageNumber,
        charCount: page.charCount,
        hasText: page.hasText,
        rotation: page.rotation,
      })),
      truncated: analysis.truncated,
      isScanned: analysis.isScanned,
    };
    documentText = analysis.totalText;
    if (analysis.truncated) {
      extraReasons.push(
        `Only the first ${analysis.pages.length} of ${analysis.pageCount} pages were processed. Upload the remaining pages separately.`,
      );
    }
    if (analysis.isScanned || analysis.textCharCount < 40) {
      mode = "pdf_multimodal";
    } else if (analysis.pages.some(page => !page.hasText)) {
      // Mixed text/scanned pages: the rendered PDF keeps every page in context.
      mode = "pdf_multimodal";
    } else {
      mode = "pdf_text";
    }
  }

  const base64 = bytes.toString("base64");

  if (mode === "pdf_text") {
    const analysis = pdfAnalysis || (await analysePdf(bytes));
    const textPages = analysis.pages.filter(page => page.hasText);
    const chunks = splitIntoChunks(textPages, TEXT_PAGES_PER_CALL).slice(0, MAX_TEXT_CALLS);
    if (textPages.length > chunks.length * TEXT_PAGES_PER_CALL) {
      extraReasons.push(
        `Only ${chunks.length * TEXT_PAGES_PER_CALL} text pages were processed out of ${textPages.length}; review the remaining pages manually.`,
      );
    }

    for (const chunk of chunks) {
      if (Date.now() - startedAt > TOTAL_TIME_BUDGET_MS) {
        throw new OcrProviderError("Extraction exceeded the total time budget. Try a smaller document.", {
          code: "ocr_timeout",
          statusCode: 504,
        });
      }
      const pageNumbers = chunk.map(page => page.pageNumber);
      const parts = [
        { text: buildExtractionUserPrompt({ documentTypeHint: hint, hasTextLayer: true, pageNumbers }) },
        { text: `DOCUMENT TEXT:\n\n${textPartsForPages(chunk)}` },
      ];
      const result = await generate({
        parts,
        systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
        responseSchema: EXTRACTION_RESPONSE_SCHEMA,
        settings,
      });
      responses.push(result.json);
    }
  } else {
    const parts = [
      {
        text: buildExtractionUserPrompt({
          documentTypeHint: hint,
          hasTextLayer: false,
          pageNumbers: pageMeta.pageCount ? [1] : [],
        }),
      },
      { inlineData: { mimeType: input.mimeType, data: base64 } },
    ];
    const result = await generate({
      parts,
      systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
      responseSchema: EXTRACTION_RESPONSE_SCHEMA,
      settings,
    });
    responses.push(result.json);
  }

  if (!responses.length) {
    throw new OcrProviderError("Gemini returned no extraction for this document.", {
      code: "ocr_empty_response",
      statusCode: 502,
    });
  }

  const mergedPayload = mergeModelPayloads(responses);
  const structured = normalizeModelPayload(mergedPayload, {
    documentTypeHint: hint,
    originalName,
    documentText,
  });

  const validation = validateFinancials(structured);
  const fieldConfidenceBundle = buildFieldConfidence({
    structured,
    validation,
    uncertainFields: structured.uncertain_fields,
  });

  const providerInfo = {
    provider: "google_gemini",
    model: settings.model,
    mode,
  };

  return buildFlatResult({
    structured,
    validation,
    fieldConfidenceBundle,
    providerInfo,
    business,
    pageMeta: { ...pageMeta, mode },
    extraReasons,
  });
}

export default {
  SUPPORTED_MIME_TYPES,
  OcrValidationError,
  OcrConfigurationError,
  extractFinancialDocument,
  normalizeModelPayload,
  mergeModelPayloads,
  normalizeDateString,
};
