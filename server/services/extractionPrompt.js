import { Type } from "@google/genai";
import { DOCUMENT_TYPES } from "../../shared/documentTypes.js";

/**
 * System instruction for every Gemini extraction call. The wording is
 * deliberate: it forbids guessing and demands null for unreadable values.
 */
export const EXTRACTION_SYSTEM_INSTRUCTION = `You are a financial document extraction engine. Read the supplied document carefully, including every page and every visible table. Extract only information supported by the document. Do not guess, assume, complete, or fabricate missing values. Preserve the exact numerical values and decimal precision shown in the source. Distinguish invoice, bill, receipt, credit note, debit note, bank statement, and other document types. Extract line items separately. Identify CGST, SGST, IGST, discounts, taxable amounts, and final totals independently. If a value is unclear, return null and flag it for manual verification. Return valid structured JSON matching the supplied schema. Never return explanatory text outside the JSON.`;

const nullableString = (description) => ({
  type: Type.STRING,
  nullable: true,
  description,
});

const nullableNumber = (description) => ({
  type: Type.NUMBER,
  nullable: true,
  description,
});

export const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    document_type: {
      type: Type.STRING,
      enum: [...DOCUMENT_TYPES],
      description:
        "Classify from the document's own wording. Use purchase_invoice/sales_invoice only when the document explicitly says so. Use other when the document is not a recognisable financial document.",
    },
    document_subtype: nullableString("The printed title, e.g. 'Tax Invoice', 'Bill of Supply', 'Electricity Bill'."),
    document_number: nullableString("Invoice, bill, receipt or note number exactly as printed."),
    document_date: nullableString("Document date as YYYY-MM-DD, converted from the printed format without changing the day/month."),
    due_date: nullableString("Payment due date as YYYY-MM-DD when printed."),
    currency: nullableString("ISO 4217 currency code inferred from the printed symbols/words, e.g. INR."),
    place_of_supply: nullableString("Place of supply / state of supply printed on the document."),
    original_document_number: nullableString("For credit/debit notes, the original invoice number."),
    original_document_date: nullableString("For credit/debit notes, the original invoice date as YYYY-MM-DD."),
    note_reason: nullableString("For credit/debit notes, the printed reason."),
    supplier: {
      type: Type.OBJECT,
      properties: {
        name: nullableString("Supplier / vendor / seller legal name."),
        address: nullableString("Supplier address exactly as printed."),
        gstin: nullableString("Supplier GSTIN exactly as printed, 15 characters."),
        state: nullableString("Supplier state name or code when printed."),
        pan: nullableString("Supplier PAN when printed."),
      },
    },
    customer: {
      type: Type.OBJECT,
      properties: {
        name: nullableString("Customer / buyer / bill-to legal name."),
        address: nullableString("Customer address exactly as printed."),
        gstin: nullableString("Customer GSTIN exactly as printed."),
        state: nullableString("Customer state name or code when printed."),
      },
    },
    amounts: {
      type: Type.OBJECT,
      properties: {
        subtotal: nullableNumber("Pre-tax value of the goods/services before discount."),
        discount: nullableNumber("Total discount applied, as a positive amount."),
        taxable_value: nullableNumber("Taxable value printed on the document (after discount)."),
        cgst: nullableNumber("Central GST amount printed."),
        sgst: nullableNumber("State GST amount printed."),
        igst: nullableNumber("Integrated GST amount printed."),
        cess: nullableNumber("Cess amount printed."),
        other_charges: nullableNumber("Freight, packing, or other charges printed."),
        round_off: nullableNumber("Round-off adjustment exactly as printed, negative when the document subtracts it."),
        total_tax: nullableNumber("Total tax printed on the document, independent of the components."),
        grand_total: nullableNumber("Final invoice/bill total exactly as printed."),
        amount_paid: nullableNumber("Amount already paid, when printed."),
        balance_due: nullableNumber("Balance due, when printed."),
      },
    },
    line_items: {
      type: Type.ARRAY,
      description: "One entry per printed line item. Never merge or re-infer rows.",
      items: {
        type: Type.OBJECT,
        properties: {
          description: nullableString("Item / product / service description as printed."),
          hsn_sac: nullableString("HSN or SAC code as printed."),
          quantity: nullableNumber("Quantity as printed."),
          unit: nullableString("Unit of measure as printed, e.g. Nos, Kg, Hrs."),
          rate: nullableNumber("Rate per unit as printed."),
          discount: nullableNumber("Line-level discount amount as printed."),
          tax_rate: nullableNumber("Applicable GST percentage for this line as printed."),
          tax_amount: nullableNumber("Tax amount for this line as printed."),
          line_total: nullableNumber("Line amount as printed on the document."),
        },
      },
    },
    page_numbers: {
      type: Type.ARRAY,
      items: { type: Type.INTEGER },
      description: "1-based page numbers the returned values came from.",
    },
    uncertain_fields: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "Names of fields that were blurry, ambiguous, or partially visible.",
    },
  },
  required: ["document_type", "amounts", "line_items"],
};

/**
 * Builds the user prompt for one extraction call.
 *
 * @param {object} input
 * @param {string|null} input.documentTypeHint Normalised user selection, if any.
 * @param {boolean} input.hasTextLayer Whether native PDF text was supplied.
 * @param {number[]} input.pageNumbers Pages included in this call.
 */
export function buildExtractionUserPrompt({ documentTypeHint = null, hasTextLayer = false, pageNumbers = [] } = {}) {
  const lines = [];

  if (hasTextLayer) {
    lines.push(
      "The selectable text of the document is supplied below, page by page, marked as '--- Page N ---'.",
      "Use the text for values and layout order, but never invent a value that is not written there.",
    );
  } else {
    lines.push(
      "The document is supplied as an attachment. Read every page, including rotated pages and photographed/scanned pages.",
      "Read tables column by column and keep each printed row as a separate line item.",
    );
  }

  if (pageNumbers.length > 1) {
    lines.push(
      `This request covers pages ${pageNumbers.join(", ")}. Only report values that appear on these pages.`,
    );
  }

  if (documentTypeHint) {
    lines.push(
      `The uploader suggested the document type "${documentTypeHint}". Treat that as a hint only: if the document itself clearly shows a different type, return the type printed on the document.`,
    );
  } else {
    lines.push("Determine the document type from the document itself. Do not assume it is an invoice.");
  }

  lines.push(
    "",
    "Numerical rules:",
    "- Indian numbers use lakh/crore grouping (1,23,456.78) and may include the ₹ symbol. Return bare numbers, never strings with symbols.",
    "- Keep the exact decimals printed. Do not round, rescale, or normalise values.",
    "- Report printed totals as they appear. Do not recompute a total and return it in place of the printed one.",
    "- If a printed value is unreadable, omit it or return null and list the field in uncertain_fields.",
    "- Distinguish CGST, SGST and IGST. A document with IGST normally has no CGST/SGST and vice versa.",
    "",
    "Return only the JSON object described by the schema.",
  );

  return lines.join("\n");
}

export default {
  EXTRACTION_SYSTEM_INSTRUCTION,
  EXTRACTION_RESPONSE_SCHEMA,
  buildExtractionUserPrompt,
};
