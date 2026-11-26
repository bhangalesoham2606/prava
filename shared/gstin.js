/**
 * GSTIN helpers. The 15th character of a GSTIN is a check digit computed from
 * the first 14 using a base-36 alternating multiplier, so a format match alone
 * is not proof of validity.
 */
const GSTIN_PATTERN = /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function normalizeGstin(value) {
  const text = String(value || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return text || null;
}

export function isValidGstinFormat(value) {
  const gstin = normalizeGstin(value);
  return Boolean(gstin && GSTIN_PATTERN.test(gstin));
}

/** Verifies the GSTIN check digit, not just the shape. */
export function hasValidGstinChecksum(value) {
  const gstin = normalizeGstin(value);
  if (!gstin || !GSTIN_PATTERN.test(gstin)) return false;

  let sum = 0;
  for (let index = 0; index < 14; index += 1) {
    const code = ALPHABET.indexOf(gstin[index]);
    if (code < 0) return false;
    const factor = index % 2 === 0 ? 1 : 2;
    const product = code * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const expected = ALPHABET[(36 - (sum % 36)) % 36];
  return expected === gstin[14];
}

export default { normalizeGstin, isValidGstinFormat, hasValidGstinChecksum };
