/**
 * Deterministic financial validation for extracted documents.
 *
 * All arithmetic runs on scaled BigInt values, never on JavaScript floats, so
 * Indian amounts such as 1,23,456.78 are compared exactly. Extracted values are
 * preserved untouched: the validator only reports what the document says next
 * to what the arithmetic says.
 */

const MINOR_DECIMALS = 2;
const QUANTITY_DECIMALS = 4;
const PERCENT_DECIMALS = 4;

export const LINE_TOLERANCE_MINOR = 2; // ₹0.02 – per-line rounding
export const TOTAL_TOLERANCE_MINOR = 1; // ₹0.01 – header rounding

function powerOfTen(exponent) {
  return 10n ** BigInt(exponent);
}

/**
 * Strips currency symbols/separators from a value. Supports Indian grouping
 * ("1,23,456.78"), the ₹ symbol, trailing "/-", "Dr/Cr" markers, parentheses
 * for negatives and both comma- and dot-decimal notations.
 */
function normaliseNumericText(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  let text = String(value).trim();
  if (!text) return null;

  text = text.replace(/^\((.*)\)$/, "-$1");
  text = text.replace(/[₹$€£¥]/g, "");
  text = text.replace(/(?:^|[\s(])(?:rs|inr|usd|eur|gbp)\.?(?=[\s\d])/gi, " ");
  text = text.replace(/\b(?:dr|cr)\b\.?/gi, "");
  text = text.replace(/[\u00a0\u2007\u202f]/g, " ");
  text = text.replace(/[\u2212\u2013\u2014]/g, "-");
  text = text.replace(/\s+/g, "");
  text = text.replace(/\/-|only/gi, "");

  if (!/\d/.test(text)) return null;

  const negative = text.startsWith("-") || text.endsWith("-");
  text = text.replace(/^-/, "").replace(/-$/, "");

  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");

  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) {
      // 1.234,56 → European notation
      text = text.replace(/\./g, "").replace(/,/g, ".");
    } else {
      text = text.replace(/,/g, "");
    }
  } else if (lastComma >= 0) {
    const groups = text.split(",");
    const last = groups[groups.length - 1] || "";
    if (groups.length === 2 && last.length > 0 && last.length <= 2) {
      text = `${groups[0]}.${last}`;
    } else {
      text = text.replace(/,/g, "");
    }
  }

  const match = text.match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  return negative ? `-${match[0]}` : match[0];
}

/**
 * Parses a decimal value into an exact scaled BigInt (half-up rounding) using
 * the requested number of fractional digits.
 */
export function parseDecimalScaled(value, decimals = MINOR_DECIMALS) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (Number.isInteger(value)) {
      // integers are exact in JS; go through string to avoid binary drift
      return BigInt(value) * powerOfTen(decimals);
    }
  }
  const text = normaliseNumericText(value);
  if (text === null) return null;

  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [wholeRaw = "0", fractionRaw = ""] = unsigned.split(".");
  const whole = wholeRaw.replace(/^0+(?=\d)/, "") || "0";
  if (!/^\d+$/.test(whole)) return null;
  if (fractionRaw && !/^\d+$/.test(fractionRaw)) return null;

  const padded = (fractionRaw + "0".repeat(decimals + 1)).slice(0, decimals + 1);
  const kept = padded.slice(0, decimals) || "0";
  const roundDigit = Number(padded[decimals] || "0");

  let scaled = BigInt(whole) * powerOfTen(decimals) + BigInt(kept);
  if (roundDigit >= 5) scaled += 1n;
  return negative ? -scaled : scaled;
}

/** Exact amount in paise (minor units), or null when unparseable. */
export function toMinorUnits(value) {
  const scaled = parseDecimalScaled(value, MINOR_DECIMALS);
  if (scaled === null) return null;
  const asNumber = Number(scaled);
  return Number.isSafeInteger(asNumber) ? asNumber : null;
}

export function minorToDecimalString(minor) {
  if (minor === null || minor === undefined) return null;
  const value = BigInt(Math.trunc(Number(minor)));
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / 100n;
  const fraction = absolute % 100n;
  return `${negative ? "-" : ""}${whole}.${String(fraction).padStart(2, "0")}`;
}

function roundDivide(numerator, denominator) {
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/** quantity × rate → minor units, exact up to four quantity decimals. */
export function multiplyQuantityByRate(quantity, rate) {
  const quantityScaled = parseDecimalScaled(quantity, QUANTITY_DECIMALS);
  const rateScaled = parseDecimalScaled(rate, MINOR_DECIMALS);
  if (quantityScaled === null || rateScaled === null) return null;
  const product = quantityScaled * rateScaled; // scaled by 10^6
  const minor = roundDivide(product, powerOfTen(QUANTITY_DECIMALS));
  const asNumber = Number(minor);
  return Number.isSafeInteger(asNumber) ? asNumber : null;
}

/** Applies a percentage to a paise amount. */
export function percentOfMinor(minor, percent) {
  if (minor === null || minor === undefined) return null;
  const percentScaled = parseDecimalScaled(percent, PERCENT_DECIMALS);
  if (percentScaled === null) return null;
  // percent scale 10^4 × minor scale 10^2
  const result = roundDivide(BigInt(Math.trunc(Number(minor))) * percentScaled, powerOfTen(6));
  const asNumber = Number(result);
  return Number.isSafeInteger(asNumber) ? asNumber : null;
}

function sumMinor(values) {
  return values.reduce((total, value) => (value === null || value === undefined ? total : total + value), 0);
}

function difference(expected, actual) {
  return Math.abs(expected - actual);
}

function buildCheck({ key, label, expected, actual, tolerance, missingMessage }) {
  if (actual === null || actual === undefined) {
    return {
      key,
      label,
      status: "skipped",
      expectedMinor: expected ?? null,
      actualMinor: null,
      differenceMinor: null,
      toleranceMinor: tolerance ?? null,
      message: missingMessage || `${label} was not present on the document.`,
    };
  }
  if (expected === null || expected === undefined) {
    return {
      key,
      label,
      status: "skipped",
      expectedMinor: null,
      actualMinor: actual,
      differenceMinor: null,
      toleranceMinor: tolerance ?? null,
      message: `${label} could not be recomputed because the supporting values are missing.`,
    };
  }
  const delta = difference(expected, actual);
  const status = delta <= (tolerance ?? TOTAL_TOLERANCE_MINOR) ? "pass" : "fail";
  return {
    key,
    label,
    status,
    expectedMinor: expected,
    actualMinor: actual,
    differenceMinor: delta,
    toleranceMinor: tolerance ?? TOTAL_TOLERANCE_MINOR,
    message:
      status === "pass"
        ? `${label} reconciles with the document.`
        : `${label} mismatch: the document states ${formatMinor(actual)} but the components total ${formatMinor(expected)} (difference ${formatMinor(delta)}).`,
  };
}

export function formatMinor(minor) {
  const text = minorToDecimalString(minor);
  return text === null ? "—" : `₹${text}`;
}

/**
 * Validates an extraction payload.
 *
 * @param {object} extraction Canonical extraction with `amounts`,
 *   `line_items`/`lineItems` and `document`.
 * @param {object} [options]
 * @param {number} [options.totalToleranceMinor]
 */
export function validateFinancials(extraction = {}, options = {}) {
  const amounts = extraction.amounts || {};
  const lineItems = Array.isArray(extraction.line_items)
    ? extraction.line_items
    : Array.isArray(extraction.lineItems)
      ? extraction.lineItems
      : [];

  const subtotal = toMinorUnits(amounts.subtotal);
  const discount = toMinorUnits(amounts.discount);
  const taxableValue = toMinorUnits(amounts.taxable_value ?? amounts.taxableValue);
  const cgst = toMinorUnits(amounts.cgst) ?? 0;
  const sgst = toMinorUnits(amounts.sgst) ?? 0;
  const igst = toMinorUnits(amounts.igst) ?? 0;
  const cess = toMinorUnits(amounts.cess) ?? 0;
  const otherCharges = toMinorUnits(amounts.other_charges ?? amounts.otherCharges);
  const roundOff = toMinorUnits(amounts.round_off ?? amounts.roundOff);
  const reportedTotalTax = toMinorUnits(amounts.total_tax ?? amounts.totalTax);
  const grandTotal = toMinorUnits(amounts.grand_total ?? amounts.grandTotal ?? amounts.total_amount);
  const amountPaid = toMinorUnits(amounts.amount_paid ?? amounts.amountPaid);
  const balanceDue = toMinorUnits(amounts.balance_due ?? amounts.balanceDue);

  const totalTolerance = options.totalToleranceMinor ?? TOTAL_TOLERANCE_MINOR;
  const checks = [];

  const lineChecks = [];
  let itemsTaxableMinor = 0;
  let itemsHaveTotals = false;

  lineItems.forEach((item, index) => {
    const label = String(item?.description || item?.name || `Line item ${index + 1}`).trim();
    const quantity = item?.quantity ?? null;
    const rate = item?.rate ?? item?.unit_price ?? null;
    const lineTotal = toMinorUnits(item?.line_total ?? item?.lineTotal ?? item?.amount);
    const lineDiscount = toMinorUnits(item?.discount) ?? 0;
    const taxRate = item?.tax_rate ?? item?.taxRate ?? null;
    const taxAmount = toMinorUnits(item?.tax_amount ?? item?.taxAmount);

    const computedGross = multiplyQuantityByRate(quantity, rate);
    const computedNet = computedGross === null ? null : computedGross - lineDiscount;

    if (lineTotal !== null) {
      itemsHaveTotals = true;
      itemsTaxableMinor += lineTotal;
    } else if (computedNet !== null) {
      itemsTaxableMinor += computedNet;
    }

    if (lineTotal !== null && computedNet !== null) {
      lineChecks.push({
        key: `line_${index + 1}`,
        label: `${label}: quantity × rate`,
        status: difference(computedNet, lineTotal) <= LINE_TOLERANCE_MINOR ? "pass" : "fail",
        expectedMinor: computedNet,
        actualMinor: lineTotal,
        differenceMinor: difference(computedNet, lineTotal),
        toleranceMinor: LINE_TOLERANCE_MINOR,
        message:
          difference(computedNet, lineTotal) <= LINE_TOLERANCE_MINOR
            ? `${label}: quantity × rate matches the printed line total.`
            : `${label}: ${quantity} × ${rate} minus discount totals ${formatMinor(computedNet)}, but the document prints ${formatMinor(lineTotal)}.`,
      });
    }

    if (taxAmount !== null && taxRate !== null && computedNet !== null) {
      const expectedTax = percentOfMinor(computedNet, taxRate);
      if (expectedTax !== null) {
        lineChecks.push({
          key: `line_${index + 1}_tax`,
          label: `${label}: tax at ${taxRate}%`,
          status: difference(expectedTax, taxAmount) <= LINE_TOLERANCE_MINOR ? "pass" : "fail",
          expectedMinor: expectedTax,
          actualMinor: taxAmount,
          differenceMinor: difference(expectedTax, taxAmount),
          toleranceMinor: LINE_TOLERANCE_MINOR,
          message:
            difference(expectedTax, taxAmount) <= LINE_TOLERANCE_MINOR
              ? `${label}: tax matches ${taxRate}% of the taxable line value.`
              : `${label}: ${taxRate}% of ${formatMinor(computedNet)} is ${formatMinor(expectedTax)}, but the document prints ${formatMinor(taxAmount)}.`,
        });
      }
    }
  });

  checks.push(...lineChecks);

  const computedTaxable = taxableValue !== null
    ? taxableValue
    : subtotal !== null
      ? subtotal - (discount ?? 0)
      : itemsHaveTotals
        ? itemsTaxableMinor
        : null;

  // Printed line totals are post-discount, so they reconcile with the taxable
  // value when it is printed, and with the subtotal otherwise.
  if (subtotal !== null || taxableValue !== null) {
    const target = taxableValue !== null ? taxableValue : subtotal;
    checks.push(buildCheck({
      key: "subtotal_vs_line_items",
      label: "Line items against the printed pre-tax value",
      expected: itemsHaveTotals ? itemsTaxableMinor : null,
      actual: target,
      tolerance: LINE_TOLERANCE_MINOR,
      missingMessage: "The pre-tax value is printed, but line items could not be recomputed.",
    }));
  }

  if (taxableValue !== null && subtotal !== null) {
    checks.push(buildCheck({
      key: "taxable_vs_subtotal",
      label: "Taxable value against subtotal less discount",
      expected: subtotal - (discount ?? 0),
      actual: taxableValue,
      tolerance: totalTolerance,
    }));
  }

  const taxComponentsTotal = cgst + sgst + igst + cess;
  checks.push(buildCheck({
    key: "total_tax",
    label: "Total tax against CGST + SGST + IGST + cess",
    expected: taxComponentsTotal,
    actual: reportedTotalTax,
    tolerance: totalTolerance,
    missingMessage: "Total tax was not printed on the document.",
  }));

  // CGST and SGST should agree within rounding for an intra-state supply.
  if (cgst > 0 && sgst > 0) {
    const tolerance = Math.max(100, Math.round(Math.max(cgst, sgst) / 100));
    const delta = difference(cgst, sgst);
    checks.push({
      key: "cgst_sgst_pair",
      label: "CGST and SGST parity",
      status: delta <= tolerance ? "pass" : "warn",
      expectedMinor: cgst,
      actualMinor: sgst,
      differenceMinor: delta,
      toleranceMinor: tolerance,
      message:
        delta <= tolerance
          ? "CGST and SGST agree for an intra-state supply."
          : `CGST (${formatMinor(cgst)}) and SGST (${formatMinor(sgst)}) differ; confirm the split matches the printed tax table.`,
    });
  }

  if (igst > 0 && (cgst > 0 || sgst > 0)) {
    checks.push({
      key: "igst_exclusivity",
      label: "IGST exclusivity",
      status: "warn",
      expectedMinor: null,
      actualMinor: igst,
      differenceMinor: null,
      toleranceMinor: null,
      message:
        "The document prints both IGST and CGST/SGST. Confirm whether the supply is inter-state, intra-state, or mixed.",
    });
  }

  // Place of supply decides the tax type; the buyer's state is the fallback.
  const supplierState = String(extraction.supplier?.gstin || "").slice(0, 2);
  const supplyState =
    String(extraction.document?.place_of_supply || "").match(/^\s*(\d{2})\b/)?.[1] ||
    String(extraction.customer?.gstin || "").slice(0, 2);
  if (supplierState && supplyState) {
    const interState = supplierState !== supplyState;
    if (interState ? cgst > 0 || sgst > 0 : igst > 0) {
      checks.push({
        key: "supply_state_tax_type",
        label: "Tax type against supply state",
        status: "warn",
        expectedMinor: null,
        actualMinor: null,
        differenceMinor: null,
        toleranceMinor: null,
        message: interState
          ? "The supplier and place of supply are in different states, but CGST/SGST is charged instead of IGST."
          : "The supplier and place of supply are in the same state, but IGST is charged.",
      });
    }
  }

  const taxForTotal = reportedTotalTax !== null ? reportedTotalTax : taxComponentsTotal;
  const expectedGrandTotal = computedTaxable === null
    ? null
    : computedTaxable + taxForTotal + (otherCharges ?? 0) + (roundOff ?? 0);

  checks.push(buildCheck({
    key: "grand_total",
    label: "Grand total against taxable value, taxes, charges and round-off",
    expected: expectedGrandTotal,
    actual: grandTotal,
    tolerance: roundOff !== null ? totalTolerance : Math.max(totalTolerance, 5),
    missingMessage: "Grand total was not printed on the document.",
  }));

  if (grandTotal !== null && amountPaid !== null) {
    checks.push(buildCheck({
      key: "balance_due",
      label: "Balance due against grand total less amount paid",
      expected: grandTotal - amountPaid,
      actual: balanceDue,
      tolerance: totalTolerance,
      missingMessage: "Balance due was not printed on the document.",
    }));
  }

  const failures = checks.filter(check => check.status === "fail");
  const warnings = checks.filter(check => check.status === "warn");
  const passed = checks.filter(check => check.status === "pass");

  let status = "insufficient_data";
  if (failures.length) status = "discrepancies";
  else if (passed.length) status = "balanced";

  return {
    status,
    checks,
    discrepancies: [...failures, ...warnings].map(check => check.message),
    summary: {
      passed: passed.length,
      failed: failures.length,
      warnings: warnings.length,
      skipped: checks.length - passed.length - failures.length - warnings.length,
    },
    extracted: {
      subtotalMinor: subtotal,
      discountMinor: discount,
      taxableValueMinor: taxableValue,
      cgstMinor: cgst,
      sgstMinor: sgst,
      igstMinor: igst,
      cessMinor: cess,
      otherChargesMinor: otherCharges,
      roundOffMinor: roundOff,
      totalTaxMinor: reportedTotalTax,
      grandTotalMinor: grandTotal,
      amountPaidMinor: amountPaid,
      balanceDueMinor: balanceDue,
    },
    calculated: {
      itemsTaxableMinor,
      subtotalMinor: subtotal,
      taxableValueMinor: computedTaxable,
      totalTaxMinor: taxComponentsTotal,
      grandTotalMinor: expectedGrandTotal,
    },
    toleranceMinor: totalTolerance,
  };
}

export default {
  parseDecimalScaled,
  toMinorUnits,
  minorToDecimalString,
  multiplyQuantityByRate,
  percentOfMinor,
  validateFinancials,
};
