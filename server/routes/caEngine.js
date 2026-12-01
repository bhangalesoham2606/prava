import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../shared/_core/errors.js";
import { requireUser, sendData, sendError } from "../_core/middleware.js";
import {
  calculateAdvanceTax,
  auditMsme43BhCompliance,
  reconcileGstr2B,
  getTdsComplianceOverview,
  auditCashTransactions,
  draftTaxNoticeDefense,
  getStatutoryComplianceCalendar,
  generateGstnReturnSchema,
  auditVendorInvoice,
  generateSchedule3Financials,
  generateForm3CDTaxAudit,
  askCaCopilotRagVector,
} from "../caEngine.js";
import { getBusinessesForUser, getBusinessForUser } from "../db.js";
import { listAccountingEntriesForUser, listDocumentsForUser } from "../operations.js";
import { buildAccountsPayable, buildAccountsReceivable } from "../arApEngine.js";
import { analyzeTdsForBusiness } from "../tdsEngine.js";

const router = Router();

async function resolveBusinessId(userId, inputBusinessId) {
  if (inputBusinessId !== undefined && inputBusinessId !== null && inputBusinessId !== "") {
    const parsed = Number(inputBusinessId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new HttpError(400, "A valid positive businessId is required.");
    }
    const member = await getBusinessForUser(parsed, userId);
    if (!member) {
      throw new HttpError(403, "You do not have access to this workspace.");
    }
    return parsed;
  }
  const bizList = await getBusinessesForUser(userId);
  return bizList?.[0]?.id;
}

async function getDocFinancialTotals(userId, businessId) {
  const docs = await listDocumentsForUser(userId, businessId);
  let revenue = 0;
  let expenses = 0;
  for (const d of docs) {
    if (!d.extraction || d.document.status === "rejected") continue;
    const sign = d.document.documentType === "credit_note" ? -1 : 1;
    const amt = (sign * (d.extraction.taxableValueMinor || d.extraction.totalMinor || 0)) / 100;
    if (d.extraction.invoiceType === "sales") revenue += amt;
    else if (d.extraction.invoiceType === "purchase") expenses += amt;
  }
  return { revenue, expenses, docs };
}

// Public: compliance calendar
router.get("/compliance-calendar", async (_req, res) => {
  try {
    const calendar = await getStatutoryComplianceCalendar();
    return sendData(res, calendar);
  } catch (error) {
    return sendError(res, error);
  }
});

// All remaining caEngine endpoints require authenticated user
router.use(requireUser);

// Advance tax
const advanceTaxHandler = async (req, res) => {
  try {
    const params = { ...req.query, ...req.body };
    let businessId = params.businessId ? parseInt(params.businessId, 10) : undefined;
    let grossRevenue = params.grossRevenue !== undefined ? parseFloat(params.grossRevenue) : undefined;
    let operatingExpenses = params.operatingExpenses !== undefined ? parseFloat(params.operatingExpenses) : undefined;
    const depreciation = params.depreciation !== undefined ? parseFloat(params.depreciation) : undefined;
    const otherIncome = params.otherIncome !== undefined ? parseFloat(params.otherIncome) : undefined;
    const deductions80C = params.deductions80C !== undefined ? parseFloat(params.deductions80C) : undefined;
    const deductions80D = params.deductions80D !== undefined ? parseFloat(params.deductions80D) : undefined;
    const tdsAlreadyDeducted = params.tdsAlreadyDeducted !== undefined ? parseFloat(params.tdsAlreadyDeducted) : undefined;
    const entityType = params.entityType;

    businessId = await resolveBusinessId(req.user.id, businessId);

    if (businessId && (grossRevenue === undefined || operatingExpenses === undefined)) {
      const totals = await getDocFinancialTotals(req.user.id, businessId);
      if (grossRevenue === undefined) grossRevenue = totals.revenue;
      if (operatingExpenses === undefined) operatingExpenses = totals.expenses;
    }

    const result = calculateAdvanceTax({
      grossRevenue: grossRevenue ?? 0,
      operatingExpenses: operatingExpenses ?? 0,
      depreciation,
      otherIncome,
      deductions80C,
      deductions80D,
      tdsAlreadyDeducted,
      entityType,
    });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/advance-tax", advanceTaxHandler);
router.post("/advance-tax", advanceTaxHandler);

function msmeInvoicesFrom(docs) {
  return docs
    .filter(d => d.extraction && d.extraction.invoiceType === "purchase" && d.document.status !== "rejected")
    .map(d => ({
      id: `INV-${d.document.id}`,
      invoiceNumber: d.extraction.invoiceNumber || `DOC-${d.document.id}`,
      vendorName: d.extraction.vendorName || "Commercial Vendor",
      udyamNumber: d.extraction.udyamNumber || "",
      // shortcut: MSME status, agreement and payment date are not extracted; add vendor master fields to replace these defaults
      enterpriseCategory: d.extraction.msmeStatus || "micro",
      hasWrittenAgreement: d.extraction.hasWrittenContract ?? true,
      invoiceDate: d.extraction.invoiceDate || null,
      invoiceAmount: (d.extraction.totalMinor || 0) / 100,
      paymentDate: d.extraction.paymentDate || null,
      daysOutstanding: d.extraction.invoiceDate ? Math.max(0, Math.floor((Date.now() - new Date(d.extraction.invoiceDate).getTime()) / 86400000)) : 0,
      status: "open",
    }));
}

// MSME 43B(h) Audit
const msmeAuditHandler = async (req, res) => {
  try {
    const params = { ...req.query, ...req.body };
    if (params.invoices && Array.isArray(params.invoices)) {
      return sendData(res, auditMsme43BhCompliance(params.invoices));
    }
    const businessId = await resolveBusinessId(req.user.id, params.businessId ? parseInt(params.businessId, 10) : undefined);
    if (businessId) {
      const docs = await listDocumentsForUser(req.user.id, businessId);
      const purchaseInvoices = msmeInvoicesFrom(docs);
      return sendData(res, auditMsme43BhCompliance(purchaseInvoices));
    }
    return sendData(res, auditMsme43BhCompliance());
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/msme-audit", msmeAuditHandler);
router.post("/msme-audit", msmeAuditHandler);

// GSTR-2B Reconcile
const gstr2bReconcileHandler = async (req, res) => {
  try {
    const params = { ...req.query, ...req.body };
    const businessId = await resolveBusinessId(req.user.id, params.businessId ? parseInt(params.businessId, 10) : undefined);
    if (businessId) {
      const docs = await listDocumentsForUser(req.user.id, businessId);
      const purchaseInvoices = docs
        .filter(d => d.extraction && d.extraction.invoiceType === "purchase")
        .map(d => ({
          invoiceNumber: d.extraction.invoiceNumber || `DOC-${d.document.id}`,
          vendorName: d.extraction.vendorName || "Commercial Vendor",
          gstin: d.extraction.gstin,
          invoiceDate: d.extraction.invoiceDate,
          taxableValue: (d.extraction.taxableValueMinor || 0) / 100,
          cgst: (d.extraction.cgstMinor || 0) / 100,
          sgst: (d.extraction.sgstMinor || 0) / 100,
          igst: (d.extraction.igstMinor || 0) / 100,
          // No GSTR-2B import exists, so nothing can be reported as matched.
          matchStatus: "not_checked",
        }));
      return sendData(res, reconcileGstr2B(purchaseInvoices));
    }
    return sendData(res, reconcileGstr2B());
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/gstr2b-reconcile", gstr2bReconcileHandler);
router.post("/gstr2b-reconcile", gstr2bReconcileHandler);

// TDS Compliance
router.get("/tds-compliance", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const { analyzeTdsForBusiness } = await import("../tdsEngine.js");
    const docs = businessId ? await listDocumentsForUser(req.user.id, businessId) : [];
    const tdsAnalysis = businessId ? analyzeTdsForBusiness(docs) : null;
    const base = getTdsComplianceOverview();

    if (tdsAnalysis && tdsAnalysis.vendorsWithTdsObligation > 0) {
      // Map live section totals into compliance breakdown
      const sectionMap = {};
      for (const v of tdsAnalysis.vendors) {
        if (v.hasTdsObligation) {
          const applicablePayment = (v.payments || []).find(p => p.applicable);
          const sec = applicablePayment?.section || "194C";
          sectionMap[sec] = (sectionMap[sec] || 0) + (v.totalTdsMinor || 0);
        }
      }
      base.totalTdsDue = Math.round((tdsAnalysis.totalTdsRequiredMinor || 0) / 100);
      base.totalTdsPendingDeposit = base.totalTdsDue;
      base.sections = base.sections.map(s => {
        const secAmtMinor = sectionMap[s.section] || 0;
        return {
          ...s,
          currentMonthDeduction: Math.round(secAmtMinor / 100),
          challanStatus: secAmtMinor > 0 ? "pending_deposit" : "compliant",
        };
      });
      base.liveVendors = tdsAnalysis.vendors;
    }

    return sendData(res, base);
  } catch (error) {
    return sendError(res, error);
  }
});

// Cash Audit
router.get("/cash-audit", async (_req, res) => {
  try {
    const result = auditCashTransactions();
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Draft Notice Defense
router.post("/draft-notice-defense", async (req, res) => {
  try {
    const schema = z.object({
      noticeType: z.enum(["gst_asmt_10", "it_143_1", "it_139_9", "gst_drc_01"]).default("gst_asmt_10"),
      taxpayerName: z.string().optional(),
      gstinOrPan: z.string().optional(),
      noticeRef: z.string().optional(),
      disputedAmount: z.number().optional(),
      assessmentYear: z.string().optional(),
    });
    const parsed = schema.parse(req.body);
    const result = draftTaxNoticeDefense(parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// GSTN Filing JSON
const gstnFilingJsonHandler = async (req, res) => {
  try {
    const params = { ...req.query, ...req.body };
    const businessId = await resolveBusinessId(req.user.id, params.businessId ? parseInt(params.businessId, 10) : undefined);
    if (!businessId) {
      return sendData(res, generateGstnReturnSchema(params || {}));
    }
    const biz = await getBusinessForUser(businessId, req.user.id);
    const docs = await listDocumentsForUser(req.user.id, businessId);
    const invoices = docs
      .filter(d => d.extraction)
      .map(d => ({
        ...d.extraction,
        originalName: d.document.originalName,
        documentId: d.document.id,
        isBlocked17_5: d.extraction.isBlocked17_5,
        blockedReason: d.extraction.blockedReason,
        direction: d.extraction.invoiceType === "sales" ? "outward" : "inward",
        taxableValue: (d.extraction.taxableValueMinor || 0) / 100,
        cgst: (d.extraction.cgstMinor || 0) / 100,
        sgst: (d.extraction.sgstMinor || 0) / 100,
        igst: (d.extraction.igstMinor || 0) / 100,
        total: (d.extraction.totalMinor || 0) / 100,
      }));

    const now = new Date();
    const defReturnPeriod = `${String(now.getMonth() + 1).padStart(2, "0")}${now.getFullYear()}`;
    const result = generateGstnReturnSchema({
      legalName: biz?.name,
      gstin: params.gstin || biz?.gstin || (invoices[0]?.gstin ?? ""),
      returnPeriod: params.returnPeriod || defReturnPeriod,
      invoices,
      isDynamic: true,
    });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/gstn-filing-json", gstnFilingJsonHandler);
router.post("/gstn-filing-json", gstnFilingJsonHandler);

// Audit Invoice
router.post("/audit-invoice", async (req, res) => {
  try {
    const schema = z.object({
      vendorName: z.string().optional(),
      vendorGstin: z.string().optional(),
      invoiceNumber: z.string().optional(),
      invoiceDate: z.string().optional(),
      taxableAmount: z.number().optional(),
      gstRate: z.number().optional(),
      sacOrHsn: z.string().optional(),
      expenseCategory: z.string().optional(),
      msmeStatus: z.enum(["micro", "small", "medium", "non_msme"]).optional(),
      hasWrittenContract: z.boolean().optional(),
    });
    const parsed = schema.parse(req.body);
    // Buyer GSTIN comes from the caller's own workspace, never from the request body.
    const businessId = await resolveBusinessId(req.user.id, req.body?.businessId);
    const business = businessId ? await getBusinessForUser(businessId, req.user.id) : null;
    const result = auditVendorInvoice({ ...parsed, buyerGstin: business?.gstin || "" });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Schedule 3 Financials
const schedule3Handler = async (req, res) => {
  try {
    const params = { ...req.query, ...req.body };
    const businessId = await resolveBusinessId(req.user.id, params.businessId ? parseInt(params.businessId, 10) : undefined);
    if (businessId) {
      const biz = await getBusinessForUser(businessId, req.user.id);
      const { revenue, expenses } = await getDocFinancialTotals(req.user.id, businessId);
      const live = (await listDocumentsForUser(req.user.id, businessId)).filter(d => d.document.status !== "rejected");
      const result = generateSchedule3Financials({
        entityName: biz?.name,
        revenue,
        expenses,
        receivables: buildAccountsReceivable(live).totalOutstandingMinor / 100,
        payables: buildAccountsPayable(live).totalOutstandingMinor / 100,
      });
      return sendData(res, result);
    }
    return sendData(res, generateSchedule3Financials());
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/schedule3-financials", schedule3Handler);
router.post("/schedule3-financials", schedule3Handler);

// Form 3CD Tax Audit
router.get("/form3cd-tax-audit", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const business = businessId ? await getBusinessForUser(businessId, req.user.id) : null;
    const docs = business ? await listDocumentsForUser(req.user.id, businessId) : [];
    const purchases = msmeInvoicesFrom(docs);
    const result = generateForm3CDTaxAudit({
      business,
      purchaseCount: purchases.length,
      msme: auditMsme43BhCompliance(purchases),
      tds: analyzeTdsForBusiness(docs.filter(d => d.document.status !== "rejected")),
    });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Ask Copilot (RAG)
router.post("/ask-copilot", async (req, res) => {
  try {
    const schema = z.object({ query: z.string().trim().min(1, "Query is required.").max(2000) });
    const parsed = schema.parse(req.body ?? {});
    const result = await askCaCopilotRagVector(parsed.query);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

// Weaviate Vector DB & RAG Health Status
router.get("/rag-status", async (_req, res) => {
  try {
    const { getVectorDbHealth } = await import("../weaviateVectorDb.js");
    const health = await getVectorDbHealth();
    return sendData(res, health);
  } catch (error) {
    return sendError(res, error);
  }
});

// -----------------------------------------------------------------------------
// High-Value Autonomous CA Workflows
// -----------------------------------------------------------------------------
import {
  analyzeAndDraftGstNotice,
  prepareAuditWorkspace,
  analyzeBooksCleanup,
  analyzeTdsWorkflow,
  reconcilePartyLedgers,
  getCompanyRocCompliance,
  getUnifiedComplianceCalendar,
} from "../services/businessWorkflows.js";

const gstNoticeDefenseBodySchema = z.object({
  businessId: z.coerce.number().int().positive().optional(),
  noticeNumber: z.string().trim().max(128).optional(),
  noticeType: z.string().trim().max(32).optional(),
  taxPeriod: z.string().trim().max(64).optional(),
  discrepancyType: z.string().trim().max(64).optional(),
  allegedTaxDifference: z.coerce.number().finite().nonnegative().max(1e12).optional(),
  noticeDate: z.string().trim().max(32).optional(),
});

const ledgerReconciliationBodySchema = z.object({
  businessId: z.coerce.number().int().positive().optional(),
  partyName: z.string().trim().min(1).max(200).optional(),
});

// 1. GST Notice Management & DRC-06 Defense
router.post("/gst-notice-defense", async (req, res) => {
  try {
    const parsed = gstNoticeDefenseBodySchema.parse(req.body ?? {});
    const businessId = await resolveBusinessId(req.user.id, parsed.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new HttpError(404, "Business workspace not found."), 404);

    const result = analyzeAndDraftGstNotice(business, parsed, await listDocumentsForUser(req.user.id, businessId));
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

// 2. Audit Preparation Workspace
router.get("/audit-workspace", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new Error("Business workspace not found."), 404);

    const result = prepareAuditWorkspace(business, await listDocumentsForUser(req.user.id, businessId));
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// 3. Accounting Books Cleanup & Suspense Clearance
router.get("/books-cleanup", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new Error("Business workspace not found."), 404);

    const result = analyzeBooksCleanup(
      business,
      await listDocumentsForUser(req.user.id, businessId),
      await listAccountingEntriesForUser(req.user.id, businessId),
    );
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// 4. TDS Compliance Workflow & 26Q Status
router.get("/tds-workflow", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new Error("Business workspace not found."), 404);

    const result = analyzeTdsWorkflow(business, await listDocumentsForUser(req.user.id, businessId));
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// 5. Vendor & Customer Ledger Reconciliation
router.post("/ledger-reconciliation", async (req, res) => {
  try {
    const parsed = ledgerReconciliationBodySchema.parse(req.body ?? {});
    const businessId = await resolveBusinessId(req.user.id, parsed.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new HttpError(404, "Business workspace not found."), 404);

    const partyName = parsed.partyName || "AWS India";
    const result = reconcilePartyLedgers(business, partyName, await listDocumentsForUser(req.user.id, businessId));
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

// 6. ROC and Corporate Compliance
router.get("/roc-compliance", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new Error("Business workspace not found."), 404);

    const result = getCompanyRocCompliance(business);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// 7. Unified Compliance Calendar
router.get("/unified-calendar", async (req, res) => {
  try {
    const businessId = await resolveBusinessId(req.user.id, req.query.businessId);
    const business = await getBusinessForUser(businessId, req.user.id);
    if (!business) return sendError(res, new Error("Business workspace not found."), 404);

    const result = getUnifiedComplianceCalendar(business);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
