/**
 * Indian GST state codes, used to derive a place of supply from a GSTIN
 * instead of hard-coding a state.
 */
export const GST_STATE_CODES = Object.freeze({
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
});

export function stateFromGstin(gstin) {
  const value = String(gstin || "").trim().toUpperCase();
  if (!/^[0-3][0-9]/.test(value)) return null;
  const code = value.slice(0, 2);
  const name = GST_STATE_CODES[code];
  return name ? `${code}-${name}` : null;
}

export default { GST_STATE_CODES, stateFromGstin };
