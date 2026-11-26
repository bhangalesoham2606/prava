/**
 * Canonical Prava document types.
 *
 * This module is the single source of truth for the client, the API layer and
 * the extraction pipeline. Every other layer must normalise through
 * `normalizeDocumentType` instead of keeping its own enum copy.
 *
 * The database `documents.documentType` column keeps the historical six-value
 * enum (invoice, credit_note, debit_note, bank_statement, receipt, other) so
 * existing rows and migrations stay valid. `documentTypeFamily` projects a
 * canonical type onto that column, while the precise type is persisted in the
 * extraction payload.
 */

export const DOCUMENT_TYPES = Object.freeze([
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
]);

export const DOCUMENT_TYPE_LABELS = Object.freeze({
  invoice: "Tax / Commercial Invoice",
  bill: "Bill / Bill of Supply",
  receipt: "Retail Receipt",
  credit_note: "Credit Note",
  debit_note: "Debit Note",
  bank_statement: "Bank Statement",
  purchase_invoice: "Purchase Invoice",
  sales_invoice: "Sales Invoice",
  utility_bill: "Utility Bill",
  other: "Other Financial Document",
});

/**
 * Canonical type -> the legacy database enum value. Keeping this projection
 * means no destructive migration is required for existing deployments.
 */
const DOCUMENT_TYPE_FAMILY = Object.freeze({
  invoice: "invoice",
  bill: "invoice",
  purchase_invoice: "invoice",
  sales_invoice: "invoice",
  utility_bill: "invoice",
  receipt: "receipt",
  credit_note: "credit_note",
  debit_note: "debit_note",
  bank_statement: "bank_statement",
  other: "other",
});

/**
 * Accepted spellings for each canonical type. These are the values older
 * clients, stored records and model output may contain.
 */
export const DOCUMENT_TYPE_ALIASES = Object.freeze({
  tax_invoice: "invoice",
  gst_invoice: "invoice",
  commercial_invoice: "invoice",
  proforma_invoice: "invoice",
  retail_invoice: "invoice",
  invoice_cum_bill: "invoice",
  tax_invoice_cum_bill: "invoice",
  service_invoice: "invoice",
  bill_of_supply: "bill",
  purchase_bill: "bill",
  expense_bill: "bill",
  cash_bill: "bill",
  retail_bill: "bill",
  hotel_bill: "bill",
  restaurant_bill: "bill",
  composition_bill: "bill",
  payment_receipt: "receipt",
  cash_receipt: "receipt",
  money_receipt: "receipt",
  retail_receipt: "receipt",
  sales_receipt: "receipt",
  voucher: "receipt",
  cash_memo: "receipt",
  credit_memo: "credit_note",
  cr_note: "credit_note",
  crnote: "credit_note",
  debit_memo: "debit_note",
  dr_note: "debit_note",
  drnote: "debit_note",
  statement: "bank_statement",
  account_statement: "bank_statement",
  bank_statement_of_account: "bank_statement",
  electricity_bill: "utility_bill",
  water_bill: "utility_bill",
  telephone_bill: "utility_bill",
  broadband_bill: "utility_bill",
  gas_bill: "utility_bill",
  mobile_bill: "utility_bill",
  municipal_bill: "utility_bill",
  purchase: "purchase_invoice",
  purchase_invoice_bill: "purchase_invoice",
  inward_invoice: "purchase_invoice",
  sales: "sales_invoice",
  sale_invoice: "sales_invoice",
  outward_invoice: "sales_invoice",
  unknown: "other",
  unclassified: "other",
  document: "other",
  auto: "__auto__",
});

/** Values the upload API accepts (canonical names plus documented aliases). */
export const DOCUMENT_TYPE_INPUTS = Object.freeze([
  ...DOCUMENT_TYPES,
  ...Object.keys(DOCUMENT_TYPE_ALIASES),
]);

function toKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z_]/g, "");
}

/**
 * Normalises any accepted spelling to a canonical document type.
 * Returns null when the value carries no recognisable type, so callers can
 * fall back deliberately instead of silently assuming "invoice".
 */
export function normalizeDocumentType(value) {
  if (value === null || value === undefined) return null;
  const key = toKey(value);
  if (!key) return null;
  if (DOCUMENT_TYPES.includes(key)) return key;
  if (Object.prototype.hasOwnProperty.call(DOCUMENT_TYPE_ALIASES, key)) {
    const mapped = DOCUMENT_TYPE_ALIASES[key];
    return mapped === "__auto__" ? null : mapped;
  }

  // Tolerate descriptive model output such as "Tax Invoice (GST)".
  if (/credit/.test(key)) return "credit_note";
  if (/debit/.test(key)) return "debit_note";
  if (/bank/.test(key) && /statement/.test(key)) return "bank_statement";
  if (/utility|electricity|water_bill|telephone|broadband|gas_bill|municipal/.test(key)) return "utility_bill";
  if (/purchase|inward/.test(key) && /invoice|bill/.test(key)) return "purchase_invoice";
  if (/(sales|sale|outward)/.test(key) && /invoice|bill/.test(key)) return "sales_invoice";
  if (/bill_of_supply|supply/.test(key) && /bill/.test(key)) return "bill";
  if (/receipt|voucher|memo/.test(key) && !/credit|debit/.test(key)) return "receipt";
  if (/bill|expense/.test(key)) return "bill";
  if (/invoice/.test(key)) return "invoice";
  return null;
}

export function isValidDocumentType(value) {
  return DOCUMENT_TYPES.includes(toKey(value));
}

/**
 * Projects a canonical type onto the values allowed by the existing MySQL
 * enum. Unknown/blank input becomes "other".
 */
export function documentTypeFamily(value) {
  const normalized = normalizeDocumentType(value);
  if (!normalized) return "other";
  return DOCUMENT_TYPE_FAMILY[normalized] || "other";
}

/** Invoice-like documents are the ones that can appear in a GST register. */
export function isInvoiceLikeDocument(value) {
  return ["invoice", "bill", "purchase_invoice", "sales_invoice", "utility_bill"].includes(
    normalizeDocumentType(value) || "",
  );
}

/** Fixed accounting direction implied by the document type, if any. */
export function documentTypeDirection(value) {
  const type = normalizeDocumentType(value);
  if (type === "purchase_invoice") return "purchase";
  if (type === "sales_invoice") return "sales";
  return null;
}

export function describeDocumentType(value) {
  const type = normalizeDocumentType(value);
  return type ? DOCUMENT_TYPE_LABELS[type] : DOCUMENT_TYPE_LABELS.other;
}

/**
 * Keyword classifier used when the extraction model does not state a document
 * type. It deliberately returns null when the text carries no classification
 * evidence: Prava must never treat a document as an invoice merely because it
 * contains financial figures.
 */
export function classifyDocumentTypeFromText(text, originalName = "") {
  const body = String(text || "").toUpperCase();
  // File names separate words with _/-; treat them as spaces so titles match.
  const name = String(originalName || "").toUpperCase().replace(/[_./-]+/g, " ");
  const haystack = `${name}\n${body}`;

  if (!haystack.trim()) return null;

  const rules = [
    ["bank_statement", /\b(BANK\s+STATEMENT|STATEMENT\s+OF\s+ACCOUNT|ACCOUNT\s+STATEMENT|PASSBOOK|OPENING\s+BALANCE|CLOSING\s+BALANCE|NEFT|IMPS|UPI\s+TRANSACTION)\b/],
    ["credit_note", /\b(CREDIT\s*NOTE|CREDIT\s*MEMO|CR\.?\s*NOTE|CR\s*MEMO|SECTION\s*34|SEC\.?\s*34)\b/],
    ["debit_note", /\b(DEBIT\s*NOTE|DEBIT\s*MEMO|DR\.?\s*NOTE|DR\s*MEMO)\b/],
    ["utility_bill", /\b(ELECTRICITY\s*BILL|UTILITY\s*BILL|TELEPHONE\s*BILL|BROADBAND\s*BILL|WATER\s*BILL|GAS\s*BILL|METER\s+READING|UNITS\s+CONSUMED|KWH|CONSUMER\s+NUMBER)\b/],
    ["receipt", /\b(PAYMENT\s*RECEIPT|CASH\s*RECEIPT|MONEY\s*RECEIPT|RETAIL\s*RECEIPT|SALES\s*RECEIPT|CASH\s*MEMO|THANK\s+YOU\s+FOR\s+YOUR\s+PAYMENT)\b/],
    // Direction-specific titles must win over the generic "bill" rule.
    ["purchase_invoice", /\b(PURCHASE\s+INVOICE|PURCHASE\s+BILL|INWARD\s+INVOICE|INWARD\s+SUPPLY)\b/],
    ["sales_invoice", /\b(SALES\s+INVOICE|SALE\s+INVOICE|OUTWARD\s+INVOICE|OUTWARD\s+SUPPLY|TAX\s+INVOICE\s*-\s*SALES)\b/],
    ["bill", /\b(BILL\s+OF\s+SUPPLY|COMPOSITION\s+TAXABLE|BILL\s*(NO|NUMBER|DATE)\.?|CASH\s+BILL|RETAIL\s+BILL|EXPENSE\s+BILL)\b/],
    ["invoice", /\b(TAX\s+INVOICE|COMMERCIAL\s+INVOICE|PROFORMA\s+INVOICE|INVOICE\s*(NO|NUMBER|DATE)\.?)\b/],
  ];

  for (const [type, pattern] of rules) {
    if (pattern.test(haystack)) return type;
  }
  return null;
}
