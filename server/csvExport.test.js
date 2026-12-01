import { describe, expect, it } from "vitest";
import { toCsv } from "../client/src/lib/csv.js";

describe("toCsv", () => {
  it("quotes cells, escapes quotes and defuses formulas but keeps negative numbers", () => {
    expect(toCsv([['A "b", c', "=SUM(A1)", -5, null]])).toBe(`"A ""b"", c","'=SUM(A1)","-5",""`);
  });
});
