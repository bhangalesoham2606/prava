import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";

vi.mock("./_core/middleware.js", async importOriginal => ({
  ...(await importOriginal()),
  requireUser: (req, _res, next) => { req.user = { id: 770001 }; next(); },
}));
// In-memory store only: never touch a configured database.
vi.hoisted(() => { process.env.DATABASE_URL = ""; });

const { default: router } = await import("./routes/caEngine.js");
const { inMemoryBusinesses } = await import("./db.js");
const { inMemoryDocuments } = await import("./operations.js");

const BIZ = 770100;
let server;
let base;
const call = async (path, body) => {
  const res = await fetch(base + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  return (await res.json()).data;
};
const doc = (id, status, extraction) => ({
  document: { id, businessId: BIZ, status, documentType: "invoice", createdAt: new Date() },
  extraction,
});

describe("CA engine routes report only real records", () => {
  beforeAll(async () => {
    inMemoryBusinesses.push({ id: BIZ, ownerUserId: 770001, name: "Route Test Co", businessType: "Private Limited Company", gstin: "29AAAAA0000A1Z5" });
    inMemoryDocuments.push(
      doc(770201, "extracted", { invoiceType: "purchase", invoiceNumber: "P1", vendorName: "V", taxableValueMinor: 100000, igstMinor: 18000, totalMinor: 118000 }),
      doc(770202, "rejected", { invoiceType: "purchase", invoiceNumber: "P2", vendorName: "V", taxableValueMinor: 900000, totalMinor: 900000 }),
    );
    const app = express();
    app.use(express.json());
    app.use(router);
    await new Promise(resolve => { server = app.listen(0, resolve); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => server.close());

  it("builds reports from the workspace's documents", async () => {
    const financials = await call("/schedule3-financials", { businessId: BIZ });
    expect(financials.profitAndLoss.expenses.totalExpenses).toBe(1000);
    expect(financials.outstanding.payables).toBe(1180);

    const form = await call(`/form3cd-tax-audit?businessId=${BIZ}`);
    expect(form.assesseeName).toBe("Route Test Co");

    const audit = await call(`/audit-workspace?businessId=${BIZ}`);
    expect(audit.evidenceIndex.find(e => e.binderIndex === "B-01").documentsIndexed).toBe(1);

    const itc = await call("/gstr2b-reconcile", { businessId: BIZ });
    expect(itc.total2BItc).toBe(0);

    const cleanup = await call(`/books-cleanup?businessId=${BIZ}`);
    expect(cleanup.scannedDocumentsCount).toBe(2);
  });

  it("takes the buyer GSTIN from the workspace, not the request", async () => {
    const result = await call("/audit-invoice", { businessId: BIZ, vendorGstin: "27BBBBB0000B1Z5", buyerGstin: "27CCCCC0000C1Z5", taxableAmount: 1000 });
    expect(result.buyerGstin).toBe("29AAAAA0000A1Z5");
    expect(result.igst).toBe(180);
  });
});
