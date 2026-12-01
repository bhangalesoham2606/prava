import { describe, expect, it } from "vitest";
import { parseGstInvoiceText } from "./gstInvoiceParser.js";
import { validateFinancials } from "./services/financialValidation.js";

describe("OCR never invents values", () => {
  it("takes the credit note's own date, not the original invoice date", () => {
    const parsed = parseGstInvoiceText("CREDIT NOTE\nCredit Note No: CN-1\nDate: 12-10-2026\nOriginal Invoice Date: 15-09-2026");
    expect(parsed.invoiceDate).toBe("2026-10-12");
  });

  it("leaves unprinted date, tax and place of supply empty", () => {
    const parsed = parseGstInvoiceText("TAX INVOICE\nInvoice No: AB-100\nTotal Amount: 1180.00");
    expect(parsed).toMatchObject({ invoiceDate: "", taxableValue: "0.00", cgst: "0.00", igst: "0.00", placeOfSupply: "", total: "1180.00" });
    expect(parsed.reviewReasons).toContain("Document date could not be read.");
  });

  it("warns when the tax type contradicts the supply state", () => {
    const check = (placeOfSupply, amounts) => validateFinancials({
      supplier: { gstin: "29AAGCB5555M1Z8" },
      document: { place_of_supply: placeOfSupply },
      amounts,
    }).checks.some(c => c.key === "supply_state_tax_type");
    expect(check("27-Maharashtra", { cgst: 9, sgst: 9 })).toBe(true);
    expect(check("27-Maharashtra", { igst: 18 })).toBe(false);
    expect(check("29-Karnataka", { igst: 18 })).toBe(true);
  });
});
