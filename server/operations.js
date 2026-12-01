import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { HttpError } from "../shared/_core/errors.js";
import {
  accountingEntries,
  actionItems,
  auditEvents,
  businessMembers,
  businesses,
  documentExtractions,
  documents,
  gstPreparations,
  gstSubmissionRequests,
  operationalTasks,
  reconciliationItems,
  reviewRequests,
  taskRequirements,
} from "../drizzle/schema.js";
import { getDb } from "./db.js";
import { checkFeatureEntitlement, consumeUsage } from "./entitlements.js";
import { extractInvoiceWithQwen, OLLAMA_MODEL } from "./services/ocrService.js";
import { storageGetSignedUrl, storagePut } from "./storage.js";
import { notifyApproval } from "./gstAdmin.js";
import { parseGstInvoiceData } from "./gstInvoiceParser.js";
import { refreshFinancialSummarySafely } from "./financeSummary.js";
import {
  DOCUMENT_TYPE_INPUTS,
  documentTypeFamily,
  normalizeDocumentType,
} from "../shared/documentTypes.js";
import { isValidGstinFormat } from "../shared/gstin.js";

import fs from "node:fs";
import path from "node:path";

const STATE_FILE = path.resolve(process.cwd(), ".storage_cache", "in_memory_operations_state.json");

export const inMemoryDocuments = [];
export const inMemoryExtractions = [];
export const inMemoryTasks = [];
export const inMemoryActionItems = [];
export const inMemoryAccountingEntries = [];
export const inMemoryReconciliationItems = [];
export const inMemoryGstPreparations = [];
export const inMemoryGstSubmissions = [];
export const inMemoryReviewRequests = [];

export function saveStateToDisk() {
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return;
  try {
    const data = {
      documents: inMemoryDocuments,
      extractions: inMemoryExtractions,
      tasks: inMemoryTasks,
      actionItems: inMemoryActionItems,
      accountingEntries: inMemoryAccountingEntries,
      reconciliationItems: inMemoryReconciliationItems,
    };
    const dir = path.dirname(STATE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.warn("[Operations] Could not persist state:", err.message);
  }
}

function loadStateFromDisk() {
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return;
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, "utf-8");
      const data = JSON.parse(raw);
      if (Array.isArray(data.documents)) {
        inMemoryDocuments.length = 0;
        inMemoryDocuments.push(...data.documents);
      }
      if (Array.isArray(data.extractions)) {
        inMemoryExtractions.length = 0;
        inMemoryExtractions.push(...data.extractions);
      }
      if (Array.isArray(data.tasks)) {
        inMemoryTasks.length = 0;
        inMemoryTasks.push(...data.tasks);
      }
      if (Array.isArray(data.actionItems)) {
        inMemoryActionItems.length = 0;
        inMemoryActionItems.push(...data.actionItems);
      }
      if (Array.isArray(data.accountingEntries)) {
        inMemoryAccountingEntries.length = 0;
        inMemoryAccountingEntries.push(...data.accountingEntries);
      }
      if (Array.isArray(data.reconciliationItems)) {
        inMemoryReconciliationItems.length = 0;
        inMemoryReconciliationItems.push(...data.reconciliationItems);
      }

      // Purge orphaned extraction and ledger items from documents that were previously deleted
      const validDocIds = new Set(inMemoryDocuments.map(d => d.document?.id).filter(Boolean));
      for (let i = inMemoryAccountingEntries.length - 1; i >= 0; i--) {
        const e = inMemoryAccountingEntries[i];
        if (e.source === "document_extraction" && e.documentId && !validDocIds.has(e.documentId)) {
          inMemoryAccountingEntries.splice(i, 1);
        }
      }
      for (let i = inMemoryExtractions.length - 1; i >= 0; i--) {
        const ext = inMemoryExtractions[i];
        if (ext.documentId && !validDocIds.has(ext.documentId)) {
          inMemoryExtractions.splice(i, 1);
        }
      }
      for (let i = inMemoryActionItems.length - 1; i >= 0; i--) {
        const ai = inMemoryActionItems[i];
        if (ai.documentId && !validDocIds.has(ai.documentId)) {
          inMemoryActionItems.splice(i, 1);
        }
      }
    }
  } catch (err) {
    console.warn("[Operations] Could not load state:", err.message);
  }
}
loadStateFromDisk();

const taskTypes = [
  "gst_return_preparation", "gst_reconciliation", "income_tax_preparation", "bookkeeping",
  "bank_reconciliation", "invoice_processing", "expense_processing", "financial_reporting",
  "payroll_assistance", "compliance_check", "tax_estimation", "receivables_management",
  "payables_management", "month_end_close", "year_end_preparation", "cash_reconciliation",
];

export const createTaskSchema = z.object({
  businessId: z.number().int().positive(),
  type: z.enum(taskTypes),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
});

export const businessIdSchema = z.object({ businessId: z.number().int().positive() });
export const taskIdSchema = z.object({ taskId: z.number().int().positive() });
export const requirementResolutionSchema = z.object({
  taskId: z.number().int().positive(),
  requirementKey: z.string().min(1).max(80),
  resolution: z.literal("skipped"),
});
export const reconciliationResolutionSchema = z.object({
  reconciliationId: z.number().int().positive(),
  resolution: z.enum(["resolved", "ignored"]),
});
/**
 * Every document type Prava can ingest. The enum is strict (no passthrough),
 * but it accepts the documented aliases and normalises them to a canonical
 * type so older clients keep working.
 */
export const documentTypeInputSchema = z
  .enum(DOCUMENT_TYPE_INPUTS)
  .transform(value => normalizeDocumentType(value) || "other");

export const uploadDocumentSchema = z.object({
  businessId: z.number().int().positive(),
  taskId: z.number().int().positive().optional(),
  originalName: z.string().min(1).max(255),
  mimeType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
  documentType: documentTypeInputSchema.default("other"),
  base64: z.string().min(4).max(28_000_000),
});
export const documentIdSchema = z.object({ documentId: z.number().int().positive() });
export const reviewDocumentSchema = z.object({
  documentId: z.number().int().positive(),
  decision: z.enum(["approve", "save_for_review"]),
  documentType: z.enum(DOCUMENT_TYPE_INPUTS).transform(value => normalizeDocumentType(value)).optional(),
  vendorName: z.string().max(200),
  gstin: z.string().max(20),
  buyerName: z.string().max(200).optional(),
  buyerGstin: z.string().max(20).optional(),
  vendorAddress: z.string().max(600).optional(),
  buyerAddress: z.string().max(600).optional(),
  invoiceNumber: z.string().max(128),
  invoiceDate: z.string().max(32),
  dueDate: z.string().max(32).optional(),
  currency: z.string().max(8).optional(),
  taxableValue: z.string().max(32),
  subtotal: z.string().max(32).optional(),
  discount: z.string().max(32).optional(),
  cgst: z.string().max(32),
  sgst: z.string().max(32),
  igst: z.string().max(32),
  cess: z.string().max(32).optional(),
  otherCharges: z.string().max(32).optional(),
  roundOff: z.string().max(32).optional(),
  totalTax: z.string().max(32).optional(),
  total: z.string().max(32),
  amountPaid: z.string().max(32).optional(),
  balanceDue: z.string().max(32).optional(),
  placeOfSupply: z.string().max(96),
  invoiceType: z.enum(["sales", "purchase", "unknown"]),
  items: z.array(z.object({
    description: z.string().optional(),
    hsn_sac: z.string().nullable().optional(),
    // The review form posts edited numbers as strings, so coerce them here.
    quantity: z.coerce.number().nullable().optional(),
    unit: z.string().nullable().optional(),
    rate: z.coerce.number().nullable().optional(),
    discount: z.coerce.number().nullable().optional(),
    tax_rate: z.coerce.number().nullable().optional(),
    tax_amount: z.coerce.number().nullable().optional(),
    amount: z.coerce.number().nullable().optional(),
  })).optional(),
});
export const authorizedSubmissionRequestSchema = z.object({
  taskId: z.number().int().positive(),
  acknowledgement: z.literal(true),
  note: z.string().trim().max(1_000).optional(),
});
export const authorizedSubmissionApprovalSchema = z.object({
  taskId: z.number().int().positive(),
  reviewerNote: z.string().trim().min(8).max(1_000),
});

export function reviewActionOutcome(decision) {
  return decision === "approve" ? "resolved" : "open";
}

/**
 * Any material change to a task's reviewed evidence voids earlier professional
 * approvals. The approval record is preserved but marked invalid so it cannot
 * be presented as current (see caApproval.js).
 */
async function invalidateApprovalsForMaterialChange(businessId, taskId, reason) {
  if (!taskId) return;
  const { invalidateCaApprovalsForTask } = await import("./caManagement.js");
  await invalidateCaApprovalsForTask(businessId, taskId, reason);
}

export function authorizedSubmissionGate(task, preparation, approval = null) {
  if (task.type !== "gst_return_preparation") return { allowed: false, reason: "Only GST return preparation tasks can enter an authorized submission workflow." };
  if (task.status !== "prepared" || preparation?.status !== "prepared") return { allowed: false, reason: "Resolve required evidence and review items before requesting authorized submission." };
  // A recorded approval that no longer binds the current evidence blocks the
  // next step even if the workspace no longer flags the task for review.
  if (approval?.approval && approval.valid === false) {
    return { allowed: false, reason: approval.reason || "The professional approval is no longer valid for the current evidence." };
  }
  if (task.requiresProfessionalReview && !approval?.valid) {
    return { allowed: false, reason: "Complete the requested professional review before seeking authorized submission." };
  }
  return { allowed: true };
}

export function canIndependentlyApproveSubmission(input) {
  if (input.workspaceRole !== "admin") return { allowed: false, reason: "A workspace administrator must approve an authorized submission request." };
  if (input.requestedByUserId === input.reviewerUserId) return { allowed: false, reason: "The requester cannot approve their own submission request." };
  if (input.status !== "awaiting_review") return { allowed: false, reason: "This submission request is no longer awaiting review." };
  return { allowed: true };
}

export function normalizeProviderFailureCode(value) {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 128);
}

export async function resolveLinkedDocumentReviewActions(db, documentId, decision) {
  if (reviewActionOutcome(decision) !== "resolved") return false;
  await db.update(actionItems).set({ status: "resolved", resolvedAt: new Date() })
    .where(and(eq(actionItems.documentId, documentId), eq(actionItems.type, "review_document"), eq(actionItems.status, "open")));
  return true;
}

const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;
const maxDocumentBytes = 15 * 1024 * 1024;

function monthBounds(period) {
  const source = period ? new Date(`${period}-01T00:00:00.000Z`) : new Date();
  const start = new Date(Date.UTC(source.getUTCFullYear(), source.getUTCMonth(), 1));
  const end = new Date(Date.UTC(source.getUTCFullYear(), source.getUTCMonth() + 1, 1));
  return { start, end };
}

function taskTitle(type, period) {
  const label = type.split("_").map(part => `${part[0]?.toUpperCase()}${part.slice(1)}`).join(" ");
  return period ? `${label} — ${period}` : label;
}

function parseMinor(value) {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).replace(/[₹,\s]/g, "").trim();
  if (!cleaned) return null;
  if (!/^-?\d+(\.\d{1,4})?$/.test(cleaned)) return null;
  const negative = cleaned.startsWith("-");
  const [whole, fraction = ""] = (negative ? cleaned.slice(1) : cleaned).split(".");
  const minor = Number(whole) * 100 + Number((fraction + "000").slice(0, 2));
  return negative ? -minor : minor;
}

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function requirementKeyForDocument(documentType, invoiceType) {
  const family = documentTypeFamily(documentType);
  if (family === "credit_note") return "credit_notes";
  if (family === "debit_note") return "debit_notes";
  if (family === "bank_statement") return "bank_transactions";
  if (family === "invoice" && invoiceType === "sales") return "sales_invoices";
  if (family === "invoice" && invoiceType === "purchase") return "purchase_invoices";
  return null;
}

export function validateExtraction(raw) {
  const safe = raw || {};
  const amounts = safe.amounts || {};

  const taxableValueMinor = parseMinor(safe.taxableValue)
    ?? parseMinor(amounts.taxable_value)
    ?? parseMinor(amounts.taxable_amount)
    ?? parseMinor(amounts.subtotal);
  const cgstMinor = parseMinor(safe.cgst) ?? parseMinor(amounts.cgst) ?? 0;
  const sgstMinor = parseMinor(safe.sgst) ?? parseMinor(amounts.sgst) ?? 0;
  const igstMinor = parseMinor(safe.igst) ?? parseMinor(amounts.igst) ?? 0;
  const cessMinor = parseMinor(safe.cess) ?? parseMinor(amounts.cess) ?? 0;
  const otherChargesMinor = parseMinor(safe.otherCharges) ?? parseMinor(amounts.other_charges) ?? 0;
  const roundOffMinor = parseMinor(safe.roundOff) ?? parseMinor(amounts.round_off) ?? 0;
  const totalMinor = parseMinor(safe.total) ?? parseMinor(amounts.grand_total) ?? parseMinor(amounts.total_amount);

  const reasons = [...(safe.reviewReasons || [])];
  if (!safe.invoiceNumber) reasons.push("Invoice number was not found.");
  if (!safe.invoiceDate || !parseDate(safe.invoiceDate)) reasons.push("Invoice date needs review.");
  if (safe.gstin && !isValidGstinFormat(safe.gstin)) reasons.push("GSTIN format needs review.");
  if (taxableValueMinor === null) reasons.push("Taxable value could not be determined.");
  if (totalMinor === null) reasons.push("Invoice total could not be determined.");

  // Compare against every printed component, including charges and round-off.
  if (taxableValueMinor !== null && totalMinor !== null) {
    const expected = taxableValueMinor + cgstMinor + sgstMinor + igstMinor + cessMinor + otherChargesMinor + roundOffMinor;
    if (Math.abs(totalMinor - expected) > 5) {
      const hasAdjustments = cessMinor !== 0 || otherChargesMinor !== 0 || roundOffMinor !== 0;
      reasons.push(
        hasAdjustments
          ? "Document total does not reconcile with the printed taxable value, taxes, charges and round-off."
          : "Invoice total does not match taxable value plus GST components.",
      );
    }
  }
  if (safe.invoiceType === "unknown") reasons.push("Invoice direction needs review before accounting categorization.");

  return {
    ...safe,
    taxableValueMinor,
    cgstMinor,
    sgstMinor,
    igstMinor,
    cessMinor,
    otherChargesMinor,
    roundOffMinor,
    totalMinor,
    invoiceDate: parseDate(safe.invoiceDate),
    reasons: Array.from(new Set(reasons)),
  };
}

/**
 * Projects the detected (or user-supplied) document type onto the value stored
 * in documents.documentType. The precise type is kept in the extraction
 * payload, so the column keeps its historical six-value contract.
 */
export function resolveDocumentType(detectedType, userSelectedType = null) {
  const detected = normalizeDocumentType(detectedType);
  if (detected) return documentTypeFamily(detected);

  const selected = normalizeDocumentType(userSelectedType);
  if (selected) return documentTypeFamily(selected);

  return "other";
}

export function calculateGstPreparation(rows) {
  let salesMinor = 0;
  let taxableValueMinor = 0;
  let cgstMinor = 0;
  let sgstMinor = 0;
  let igstMinor = 0;
  let inputTaxCreditMinor = 0;
  let documentsRequiringReview = 0;
  for (const row of rows) {
    const tax = (row.cgstMinor ?? 0) + (row.sgstMinor ?? 0) + (row.igstMinor ?? 0);
    if (row.status !== "extracted" || row.invoiceType === "unknown" || row.invoiceType === null) documentsRequiringReview += 1;

    let isCredit = false;
    if (row.documentType === "credit_note") isCredit = true;
    if (row.extractedData) {
      try {
        const parsed = typeof row.extractedData === "string" ? JSON.parse(row.extractedData) : row.extractedData;
        if (parsed.isCreditNote || parsed.documentType === "credit_note") isCredit = true;
      } catch {}
    }

    if (row.invoiceType === "sales") {
      if (isCredit) {
        salesMinor -= row.totalMinor ?? 0;
        taxableValueMinor -= row.taxableValueMinor ?? 0;
        cgstMinor -= row.cgstMinor ?? 0;
        sgstMinor -= row.sgstMinor ?? 0;
        igstMinor -= row.igstMinor ?? 0;
      } else {
        salesMinor += row.totalMinor ?? 0;
        taxableValueMinor += row.taxableValueMinor ?? 0;
        cgstMinor += row.cgstMinor ?? 0;
        sgstMinor += row.sgstMinor ?? 0;
        igstMinor += row.igstMinor ?? 0;
      }
    }
    if (row.invoiceType === "purchase") {
      if (isCredit) {
        inputTaxCreditMinor -= tax;
      } else {
        inputTaxCreditMinor += tax;
      }
    }
  }
  return {
    salesMinor: Math.max(0, salesMinor),
    taxableValueMinor: Math.max(0, taxableValueMinor),
    cgstMinor: Math.max(0, cgstMinor),
    sgstMinor: Math.max(0, sgstMinor),
    igstMinor: Math.max(0, igstMinor),
    inputTaxCreditMinor: Math.max(0, inputTaxCreditMinor),
    netTaxPositionMinor: Math.max(0, cgstMinor + sgstMinor + igstMinor - inputTaxCreditMinor),
    documentsRequiringReview,
  };
}

async function requireMember(userId, businessId) {
  const db = await getDb();
  if (!db) {
    const { inMemoryBusinesses, inMemoryBusinessMembers } = await import("./db.js");
    const biz = inMemoryBusinesses.find(b => Number(b.id) === Number(businessId));
    if (!biz) {
      throw new HttpError(404, "Workspace not found.");
    }
    // The development store enforces the same boundary as MySQL: an explicit
    // owner or an active membership row. No shared-demo or admin bypass.
    const isOwner = biz.ownerUserId != null && Number(biz.ownerUserId) === Number(userId);
    const membership = inMemoryBusinessMembers.find(m =>
      Number(m.businessId) === Number(businessId)
      && Number(m.userId) === Number(userId)
      && m.status !== "removed"
      && m.status !== "revoked",
    );
    if (!isOwner && !membership) {
      throw new HttpError(403, "You do not have permission to access this business workspace.");
    }
    return {
      businessId: biz.id,
      name: biz.name,
      gstin: biz.gstin || "",
      gstStatus: biz.gstStatus || "registered",
      role: isOwner ? "owner" : membership.role,
    };
  }
  const member = await db.select({
    businessId: businesses.id,
    name: businesses.name,
    gstin: businesses.gstin,
    gstStatus: businesses.gstStatus,
    role: businessMembers.role,
  }).from(businessMembers).innerJoin(businesses, eq(businessMembers.businessId, businesses.id))
    .where(and(eq(businessMembers.userId, userId), eq(businesses.id, businessId))).limit(1);
  if (!member[0]) throw new Error("You do not have access to this workspace.");
  return member[0];
}

async function audit(businessId, actorUserId, action, entityType, entityId, taskId, metadata) {
  const db = await getDb();
  if (!db) return;
  await db.insert(auditEvents).values({ businessId, actorUserId, action, entityType, entityId, taskId, metadata: metadata ? JSON.stringify(metadata) : null });
}

export async function createOperationalTask(userId, input) {
  const business = await requireMember(userId, input.businessId);
  const db = await getDb();
  if (input.type === "gst_return_preparation") {
    const entitlement = await checkFeatureEntitlement(input.businessId, "GST_PREPARATION");
    if (!entitlement.allowed) throw new Error(entitlement.reason);
  }
  const { start, end } = monthBounds(input.period);
  const requirementsList = input.type === "gst_return_preparation"
    ? [
        ["business_gstin", "Business tax registration ID", business.gstin ? "complete" : "missing", "A tax registration ID may be required for this workflow."],
        ["sales_invoices", "Sales invoices", "missing", "Upload sales invoices for the selected period."],
        ["purchase_invoices", "Purchase invoices", "missing", "Upload purchase invoices for the selected period."],
        ["credit_notes", "Credit notes", "missing", "Upload relevant credit notes or mark not applicable."],
        ["debit_notes", "Debit notes", "missing", "Upload relevant debit notes or mark not applicable."],
        ["bank_transactions", "Bank transactions", "missing", "Upload a bank statement or connect records when supported."],
        ["filing_period", "Confirm filing period", "complete", `${start.toISOString().slice(0, 7)} selected.`],
      ]
    : input.type === "cash_reconciliation"
      ? [
          ["bank_statement", "Bank statement", "missing", "Upload a bank statement for the selected period. Prava will stage it as source evidence; transaction-level extraction is not activated."],
          ["reconciliation_period", "Confirm reconciliation period", "complete", `${start.toISOString().slice(0, 7)} selected.`],
        ]
      : [["business_profile", "Business profile", "complete", "Workspace profile is available."]];

  if (!db) {
    const taskId = inMemoryTasks.length + 1;
    const requirements = requirementsList.map(([requirementKey, label, status, note], idx) => ({
      id: idx + 1,
      taskId,
      requirementKey,
      label,
      status,
      note,
      resolvedAt: status === "complete" ? new Date() : null,
      createdAt: new Date(),
    }));
    const missing = requirementsList.filter(([, , status]) => status === "missing");
    if (missing.length) {
      inMemoryActionItems.push({
        id: inMemoryActionItems.length + 1,
        businessId: input.businessId,
        taskId,
        type: "missing_information",
        title: `${missing.length} items are needed to continue`,
        description: missing.map(([, label]) => label).join(" · "),
        priority: "high",
        status: "open",
        createdAt: new Date(),
        resolvedAt: null,
      });
    }
    const newTask = {
      id: taskId,
      businessId: input.businessId,
      createdByUserId: userId,
      type: input.type,
      title: taskTitle(input.type, input.period),
      status: "collecting",
      periodStart: start,
      periodEnd: end,
      description: "A guided financial-operations task. Preparation is not official submission.",
      requiresProfessionalReview: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
      workspaceRole: "owner",
      requirements,
      preparation: null,
      reviewRequest: null,
      submissionRequest: null,
    };
    inMemoryTasks.unshift(newTask);
    if (input.type === "gst_return_preparation") await consumeUsage(input.businessId, "gst_workflows");
    await audit(input.businessId, userId, "task.created", "operationalTask", String(taskId), taskId, { type: input.type });
    return newTask;
  }
  const inserted = await db.insert(operationalTasks).values({
    businessId: input.businessId,
    createdByUserId: userId,
    type: input.type,
    title: taskTitle(input.type, input.period),
    status: "collecting",
    periodStart: start,
    periodEnd: end,
    description: "A guided financial-operations task. Preparation is not official submission.",
  }).$returningId();
  const taskId = inserted[0]?.id;
  if (!taskId) throw new Error("Task could not be created.");
  await db.insert(taskRequirements).values(requirementsList.map(([requirementKey, label, status, note]) => ({ taskId, requirementKey, label, status, note })));
  const missing = requirementsList.filter(([, , status]) => status === "missing");
  if (missing.length) await db.insert(actionItems).values({
    businessId: input.businessId,
    taskId,
    type: "missing_information",
    title: `${missing.length} items are needed to continue`,
    description: missing.map(([, label]) => label).join(" · "),
    priority: "high",
  });
  if (input.type === "gst_return_preparation") await consumeUsage(input.businessId, "gst_workflows");
  await audit(input.businessId, userId, "task.created", "operationalTask", String(taskId), taskId, { type: input.type });
  return getTaskForUser(userId, taskId);
}

export async function listTasksForUser(userId, businessId) {
  await requireMember(userId, businessId);
  const db = await getDb();
  if (!db) {
    return inMemoryTasks.filter(t => t.businessId === businessId);
  }
  return db.select().from(operationalTasks).where(eq(operationalTasks.businessId, businessId)).orderBy(desc(operationalTasks.updatedAt));
}

export async function getTaskForUser(userId, taskId) {
  const db = await getDb();
  if (!db) {
    const task = inMemoryTasks.find(t => t.id === Number(taskId) || String(t.id) === String(taskId));
    if (!task) throw new HttpError(403, "You do not have access to this task.");
    const membership = await requireMember(userId, task.businessId);
    const id = task.id;
    const prep = inMemoryGstPreparations.find(p => p.taskId === id || String(p.taskId) === String(id)) ?? task.preparation ?? null;
    const sub = inMemoryGstSubmissions.filter(s => s.taskId === id || String(s.taskId) === String(id)).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? task.submissionRequest ?? null;
    const rev = inMemoryReviewRequests.filter(r => r.taskId === id || String(r.taskId) === String(id)).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? task.reviewRequest ?? null;
    return {
      ...task,
      workspaceRole: task.workspaceRole ?? membership.role,
      preparation: prep,
      submissionRequest: sub,
      reviewRequest: rev,
    };
  }
  const task = await db.select({ task: operationalTasks, role: businessMembers.role }).from(operationalTasks)
    .innerJoin(businessMembers, eq(operationalTasks.businessId, businessMembers.businessId))
    .where(and(eq(operationalTasks.id, taskId), eq(businessMembers.userId, userId))).limit(1);
  if (!task[0]) throw new HttpError(403, "You do not have access to this task.");
  const requirements = await db.select().from(taskRequirements).where(eq(taskRequirements.taskId, taskId));
  const preparation = await db.select().from(gstPreparations).where(eq(gstPreparations.taskId, taskId)).limit(1);
  const submissionRequest = await db.select().from(gstSubmissionRequests).where(eq(gstSubmissionRequests.taskId, taskId)).orderBy(desc(gstSubmissionRequests.createdAt), desc(gstSubmissionRequests.id)).limit(1);
  const review = await db.select().from(reviewRequests).where(eq(reviewRequests.taskId, taskId)).orderBy(desc(reviewRequests.createdAt), desc(reviewRequests.id)).limit(1);
  return { ...task[0].task, workspaceRole: task[0].role, requirements, preparation: preparation[0] ?? null, reviewRequest: review[0] ?? null, submissionRequest: submissionRequest[0] ?? null };
}

export async function getActionCenter(userId, businessId) {
  await requireMember(userId, businessId);
  const db = await getDb();
  if (!db) {
    return inMemoryActionItems.filter(a => a.businessId === businessId && a.status === "open");
  }
  return db.select().from(actionItems).where(and(eq(actionItems.businessId, businessId), eq(actionItems.status, "open"))).orderBy(desc(actionItems.createdAt));
}

export async function resolveActionItem(userId, actionId, resolution) {
  const db = await getDb();
  if (!db) {
    const item = inMemoryActionItems.find(a => a.id === actionId);
    if (!item) throw new Error("Action item not found.");
    await requireMember(userId, item.businessId);
    item.status = resolution;
    item.resolvedAt = new Date();
    return { success: true };
  }
  const action = await db.select({ action: actionItems, role: businessMembers.role }).from(actionItems)
    .innerJoin(businessMembers, eq(actionItems.businessId, businessMembers.businessId))
    .where(and(eq(actionItems.id, actionId), eq(businessMembers.userId, userId))).limit(1);
  if (!action[0]) throw new Error("You do not have access to this action.");
  await db.update(actionItems).set({ status: resolution, resolvedAt: new Date() }).where(eq(actionItems.id, actionId));
  await audit(action[0].action.businessId, userId, `action.${resolution}`, "actionItem", String(actionId), action[0].action.taskId ?? undefined);
  return { success: true };
}

export async function resolveTaskRequirement(userId, input) {
  const task = await getTaskForUser(userId, input.taskId);
  if (!task) throw new Error("Task not found.");
  const requirement = task.requirements.find(item => item.requirementKey === input.requirementKey);
  if (!requirement) throw new Error("Checklist item not found.");
  if (!["credit_notes", "debit_notes", "bank_transactions"].includes(input.requirementKey)) {
    throw new Error("This checklist item requires source evidence or an updated business profile; it cannot be skipped.");
  }
  const db = await getDb();
  if (!db) {
    requirement.status = input.resolution;
    requirement.resolvedAt = new Date();
    return task;
  }
  await db.update(taskRequirements).set({ status: input.resolution, resolvedAt: new Date() })
    .where(eq(taskRequirements.id, requirement.id));
  await audit(task.businessId, userId, `requirement.${input.resolution}`, "taskRequirement", String(requirement.id), input.taskId, { requirementKey: input.requirementKey });
  return getTaskForUser(userId, input.taskId);
}

async function extractInvoice(storageKey, mimeType, bytes = null, originalName = "", business = null, documentTypeHint = null) {
  if (!bytes || bytes.length === 0) {
    throw new Error("The uploaded file is empty.");
  }

  try {
    const extracted = await extractInvoiceWithQwen(bytes, mimeType, originalName, business, { documentTypeHint });
    if (extracted) return extracted;
  } catch (error) {
    // Any Gemini failure (invalid key, billing, disabled API, restricted key,
    // quota, unknown model, timeout, blocked document) is reported exactly as it
    // happened. Falling back to the local text parser here would present a
    // partial guess as if Gemini had read the document.
    if (String(error?.code || "").startsWith("ocr_")) throw error;
    const code = error?.code || "";
    const nonRecoverable = [
      "ocr_invalid_input",
      "ocr_unsupported_type",
      "ocr_empty_file",
      "ocr_invalid_pdf",
      "ocr_file_too_large",
      "pdf_encrypted",
      "pdf_invalid_header",
      "pdf_invalid",
    ];
    if (nonRecoverable.includes(code)) throw error;
    console.warn("[OCR] Gemini extraction failed:", error?.message);
    return withLocalParserFallback(
      bytes,
      mimeType,
      originalName,
      business,
      error?.message || "Gemini extraction failed.",
    );
  }

  // No cloud provider configured (no GEMINI_API_KEY and no local vision model).
  return withLocalParserFallback(
    bytes,
    mimeType,
    originalName,
    business,
    "Gemini is not configured, so the server used its local text parser instead.",
  );
}

/**
 * Deterministic local parser used only when the vision provider is
 * unavailable. The result is always labelled and always flagged for review so
 * it can never be mistaken for a verified Gemini extraction.
 */
async function withLocalParserFallback(bytes, mimeType, originalName, business, reason) {
  const parsed = await parseGstInvoiceData(bytes, mimeType, originalName, business);
  return {
    ...parsed,
    provider: "local_text_parser",
    model: "offline-gst-engine",
    verification: {
      status: "unverified",
      reason: "Extracted by the local text parser; nothing is verified until a user confirms the values.",
      verifiedByUserId: null,
      verifiedAt: null,
    },
    reviewReasons: [
      ...(parsed.reviewReasons || []),
      `${reason} Confirm every field against the source document.`,
    ],
  };
}

export async function uploadAndProcessDocument(userId, input) {
  const business = await requireMember(userId, input.businessId);
  const entitlement = await checkFeatureEntitlement(input.businessId, "AI_DOCUMENT_EXTRACTION");
  if (!entitlement.allowed) throw new Error(entitlement.reason);
  if (input.taskId) {
    const task = await getTaskForUser(userId, input.taskId);
    if (!task || task.businessId !== input.businessId) throw new Error("Document task does not belong to this workspace.");
    if (input.documentType === "bank_statement" && task.type !== "cash_reconciliation") {
      throw new Error("Bank-statement intake is currently available only for cash-reconciliation tasks.");
    }
  }
  if (input.documentType === "bank_statement" && !input.taskId) {
    throw new Error("Attach a bank statement to a cash-reconciliation task.");
  }
  // A newly uploaded source document is a material change to the evidence set.
  if (input.taskId) {
    await invalidateApprovalsForMaterialChange(
      input.businessId,
      input.taskId,
      "A new source document was uploaded after the previous review.",
    );
  }
  const bytes = Buffer.from(input.base64, "base64");
  if (bytes.length === 0 || bytes.length > maxDocumentBytes) throw new Error("Documents must be smaller than 15 MB.");
  const safeName = input.originalName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const stored = await storagePut(`businesses/${input.businessId}/documents/${safeName}`, bytes, input.mimeType);
  const db = await getDb();
  if (!db) {
    const documentId = inMemoryDocuments.length + 1;
    const docStatus = input.documentType === "bank_statement" ? "uploaded" : "extracting";
    const documentRecord = {
      id: documentId,
      businessId: input.businessId,
      taskId: input.taskId ?? null,
      uploadedByUserId: userId,
      storageKey: stored.key,
      storageUrl: stored.url,
      originalName: input.originalName,
      mimeType: input.mimeType,
      sizeBytes: bytes.length,
      documentType: documentTypeFamily(input.documentType),
      status: docStatus,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (input.documentType === "bank_statement") {
      inMemoryDocuments.unshift({ document: documentRecord, extraction: null });
      saveStateToDisk();
      return { documentId, status: "uploaded", reviewReasons: ["Bank statement stored as source evidence."] };
    }

    let extractionRecord = null;
    let extractionStatus = "needs_review";
    let reasons = [];
    let extractionError = null;
    try {
      const raw = await extractInvoice(
        stored.key,
        input.mimeType,
        bytes,
        input.originalName,
        business,
        input.documentType === "other" ? null : input.documentType,
      );
      const validated = validateExtraction(raw);
      reasons = [...validated.reasons];

      // Check for duplicate invoice in this business workspace
      if (raw.invoiceNumber && raw.invoiceNumber.length >= 3 && !raw.invoiceNumber.startsWith("INV-")) {
        const isDup = inMemoryDocuments.some(d => {
          if (d.document?.businessId !== input.businessId || d.document?.id === documentId) return false;
          const ext = inMemoryExtractions.find(e => e.documentId === d.document?.id);
          return ext && ext.invoiceNumber && ext.invoiceNumber.toLowerCase() === raw.invoiceNumber.toLowerCase();
        });
        if (isDup) {
          reasons.push(`Duplicate document detected: Invoice "${raw.invoiceNumber}" is already recorded in this workspace.`);
        }
      }

      extractionStatus = reasons.length ? "needs_review" : "extracted";
      const resolvedType = resolveDocumentType(raw.documentType, input.documentType);
      documentRecord.documentType = resolvedType;
      extractionRecord = {
        id: inMemoryExtractions.length + 1,
        documentId,
        model: raw.model || OLLAMA_MODEL || "qwen2.5vl:7b",
        provider: raw.provider || "local_text_parser",
        status: extractionStatus,
        confidenceBps: raw.confidenceBps ?? (extractionStatus === "extracted" ? 9000 : 5000),
        vendorName: raw.vendorName || null,
        gstin: raw.gstin || null,
        buyerName: raw.buyerName || null,
        buyerGstin: raw.buyerGstin || null,
        documentSubtype: raw.documentSubtype || null,
        invoiceNumber: raw.invoiceNumber || null,
        invoiceDate: validated.invoiceDate,
        dueDate: raw.dueDate || null,
        taxableValueMinor: validated.taxableValueMinor,
        cgstMinor: validated.cgstMinor,
        sgstMinor: validated.sgstMinor,
        igstMinor: validated.igstMinor,
        cessMinor: validated.cessMinor,
        totalMinor: validated.totalMinor,
        placeOfSupply: raw.placeOfSupply || null,
        invoiceType: raw.invoiceType || "unknown",
        documentType: raw.documentType || resolvedType,
        verification: raw.verification || { status: "unverified" },
        fieldConfidence: raw.fieldConfidence || null,
        financialValidation: raw.validation || null,
        extractedData: JSON.stringify({ ...raw, reviewReasons: reasons }),
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      if (validated.totalMinor !== null) {
        const isCredit = raw.isCreditNote || resolvedType === "credit_note";
        let entryType;
        let category;
        let accountName;

        if (raw.invoiceType === "sales") {
          accountName = raw.buyerName ? `Customer: ${raw.buyerName}` : "Customer Receivables";
          if (isCredit) {
            entryType = "debit";
            category = "sales_return";
          } else {
            entryType = "credit";
            category = "revenue";
          }
        } else {
          accountName = raw.vendorName ? `Vendor: ${raw.vendorName}` : "Commercial Vendor";
          if (isCredit) {
            entryType = "credit";
            category = "purchase_return";
          } else {
            entryType = "debit";
            category = "operating_expense";
          }
        }

        inMemoryAccountingEntries.push({
          id: inMemoryAccountingEntries.length + 1,
          businessId: input.businessId,
          taskId: input.taskId ?? null,
          documentId,
          entryDate: validated.invoiceDate ?? new Date(),
          accountName,
          entryType,
          amountMinor: validated.totalMinor,
          category,
          reviewStatus: extractionStatus,
          source: "document_extraction",
          createdAt: new Date(),
        });
      }
    } catch (error) {
      // The document could not be read at all. Record the failure honestly
      // instead of inventing a successful extraction.
      const message = error instanceof Error ? error.message : "Document extraction failed.";
      extractionError = {
        code: error?.code || "ocr_provider_failed",
        message,
        hint: error?.hint || null,
        providerStatus: error?.details?.providerStatus || null,
      };
      extractionStatus = "needs_review";
      documentRecord.status = extractionStatus;
      documentRecord.errorMessage = message;
      reasons = [
        `Automated extraction could not be completed: ${message}`,
        ...(extractionError.hint ? [extractionError.hint] : []),
      ];
      extractionRecord = {
        id: inMemoryExtractions.length + 1,
        documentId,
        model: "unavailable",
        provider: "none",
        status: extractionStatus,
        confidenceBps: 0,
        vendorName: null,
        gstin: null,
        invoiceNumber: null,
        invoiceDate: null,
        taxableValueMinor: null,
        cgstMinor: null,
        sgstMinor: null,
        igstMinor: null,
        totalMinor: null,
        placeOfSupply: null,
        invoiceType: "unknown",
        documentType: documentTypeFamily(input.documentType),
        verification: { status: "unverified" },
        extractedData: JSON.stringify({ reviewReasons: reasons, extractionError }),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    }

    documentRecord.status = extractionStatus;
    inMemoryExtractions.push(extractionRecord);
    inMemoryDocuments.unshift({ document: documentRecord, extraction: extractionRecord });
    saveStateToDisk();
    if (reasons.length) {
      inMemoryActionItems.push({
        id: inMemoryActionItems.length + 1,
        businessId: input.businessId,
        taskId: input.taskId ?? null,
        documentId,
        type: "review_document",
        title: `Review ${input.originalName}`,
        description: reasons.join(" "),
        priority: "high",
        status: "open",
        createdAt: new Date(),
        resolvedAt: null,
      });
    }

    if (extractionRecord) {
      import("./weaviateVectorDb.js").then((m) => m.indexDocumentVector({
        documentId,
        businessId: input.businessId,
        vendorName: extractionRecord.vendorName,
        invoiceNumber: extractionRecord.invoiceNumber,
        invoiceDate: extractionRecord.invoiceDate,
        totalMinor: extractionRecord.totalMinor,
        taxableValueMinor: extractionRecord.taxableValueMinor,
        cgstMinor: extractionRecord.cgstMinor,
        sgstMinor: extractionRecord.sgstMinor,
        igstMinor: extractionRecord.igstMinor,
        gstin: extractionRecord.gstin,
        invoiceType: extractionRecord.invoiceType,
      })).catch(() => {});
    }

    return { documentId, status: extractionStatus, reviewReasons: reasons, extractionError };
  }
  const inserted = await db.insert(documents).values({
    businessId: input.businessId,
    taskId: input.taskId ?? null,
    uploadedByUserId: userId,
    storageKey: stored.key,
    storageUrl: stored.url,
    originalName: input.originalName,
    mimeType: input.mimeType,
    sizeBytes: bytes.length,
    documentType: documentTypeFamily(input.documentType),
    status: input.documentType === "bank_statement" ? "uploaded" : "extracting",
  }).$returningId();
  const documentId = inserted[0]?.id;
  if (!documentId) throw new Error("Document record could not be created.");
  if (input.documentType === "bank_statement") {
    const statementTaskId = input.taskId;
    await db.update(taskRequirements).set({ status: "complete", resolvedAt: new Date() })
      .where(and(eq(taskRequirements.taskId, statementTaskId), eq(taskRequirements.requirementKey, "bank_statement")));
    await db.update(actionItems).set({ status: "resolved", resolvedAt: new Date() })
      .where(and(eq(actionItems.taskId, statementTaskId), eq(actionItems.type, "missing_information"), eq(actionItems.status, "open")));
    await audit(input.businessId, userId, "bank_statement.intake_staged", "document", String(documentId), input.taskId, { extraction: "not_activated", assertion: "source_evidence_only" });
    return { documentId, status: "uploaded", reviewReasons: ["Bank statement stored as source evidence. Transaction-level extraction has not been activated."] };
  }
  try {
    const raw = await extractInvoice(
      stored.key,
      input.mimeType,
      bytes,
      input.originalName,
      business,
      input.documentType === "other" ? null : input.documentType,
    );
    const validated = validateExtraction(raw);
    const extractionStatus = validated.reasons.length ? "needs_review" : "extracted";
    const resolvedType = resolveDocumentType(raw.documentType, input.documentType);
    await db.insert(documentExtractions).values({
      documentId,
      model: raw.model || OLLAMA_MODEL || "qwen2.5vl:7b",
      status: extractionStatus,
      confidenceBps: raw.confidenceBps ?? (extractionStatus === "extracted" ? 9000 : 5000),
      vendorName: raw.vendorName || null,
      gstin: raw.gstin || null,
      invoiceNumber: raw.invoiceNumber || null,
      invoiceDate: validated.invoiceDate,
      taxableValueMinor: validated.taxableValueMinor,
      cgstMinor: validated.cgstMinor,
      sgstMinor: validated.sgstMinor,
      igstMinor: validated.igstMinor,
      totalMinor: validated.totalMinor,
      placeOfSupply: raw.placeOfSupply || null,
      invoiceType: raw.invoiceType,
      extractedData: JSON.stringify({ ...raw, reviewReasons: validated.reasons }),
    });
    await db.update(documents).set({ status: extractionStatus, documentType: resolvedType }).where(eq(documents.id, documentId));
    if (validated.totalMinor !== null) {
      const isCredit = raw.isCreditNote || resolvedType === "credit_note";
      let entryType;
      let category;
      let accountName;

      if (raw.invoiceType === "sales") {
        accountName = raw.buyerName ? `Customer: ${raw.buyerName}` : "Customer Receivables";
        if (isCredit) {
          entryType = "debit";
          category = "sales_return";
        } else {
          entryType = "credit";
          category = "revenue";
        }
      } else {
        accountName = raw.vendorName ? `Vendor: ${raw.vendorName}` : "Commercial Vendor";
        if (isCredit) {
          entryType = "credit";
          category = "purchase_return";
        } else {
          entryType = "debit";
          category = "operating_expense";
        }
      }

      await db.insert(accountingEntries).values({
        businessId: input.businessId,
        taskId: input.taskId ?? null,
        documentId,
        entryDate: validated.invoiceDate ?? new Date(),
        accountName,
        entryType,
        amountMinor: validated.totalMinor,
        category,
        reviewStatus: "needs_review",
        source: "document_extraction",
      });
    }
    if (validated.reasons.length) {
      await db.insert(actionItems).values({
        businessId: input.businessId,
        taskId: input.taskId ?? null,
        documentId,
        type: "review_document",
        title: `Review ${input.originalName}`,
        description: validated.reasons.join(" "),
        priority: "high",
      });
    }
    const requirementKey = requirementKeyForDocument(raw.documentType || input.documentType, raw.invoiceType);
    if (input.taskId && requirementKey) {
      await db.update(taskRequirements).set({ status: extractionStatus === "extracted" ? "complete" : "needs_review", resolvedAt: extractionStatus === "extracted" ? new Date() : null })
        .where(and(eq(taskRequirements.taskId, input.taskId), eq(taskRequirements.requirementKey, requirementKey)));
    }
    await consumeUsage(input.businessId, "documents_processed");
    await consumeUsage(input.businessId, "ai_requests");
    await audit(input.businessId, userId, "document.extracted", "document", String(documentId), input.taskId, { status: extractionStatus });

    // Extracted financials must be visible on the Command Center immediately,
    // not only inside Documents & Vault.
    await refreshFinancialSummarySafely(db, input.businessId, "document-extraction");

    import("./weaviateVectorDb.js").then((m) => m.indexDocumentVector({
      documentId,
      businessId: input.businessId,
      vendorName: raw.vendorName || raw.buyerName,
      invoiceNumber: raw.invoiceNumber,
      invoiceDate: validated.invoiceDate,
      totalMinor: validated.totalMinor,
      taxableValueMinor: validated.taxableValueMinor,
      cgstMinor: validated.cgstMinor,
      sgstMinor: validated.sgstMinor,
      igstMinor: validated.igstMinor,
      gstin: raw.gstin,
      invoiceType: raw.invoiceType,
    })).catch(() => {});

    return { documentId, status: extractionStatus, reviewReasons: validated.reasons };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Document extraction failed.";
    const extractionError = {
      code: error?.code || "ocr_provider_failed",
      message,
      hint: error?.hint || null,
      providerStatus: error?.details?.providerStatus || null,
    };
    await db.update(documents).set({ status: "needs_review", errorMessage: message }).where(eq(documents.id, documentId));
    await db.insert(actionItems).values({
      businessId: input.businessId,
      taskId: input.taskId ?? null,
      documentId,
      type: "review_document",
      title: `Review ${input.originalName}`,
      description: `Prava could not complete automated extraction: ${message}`,
      priority: "high",
    });
    await audit(input.businessId, userId, "document.extraction_failed", "document", String(documentId), input.taskId, { code: extractionError.code });
    return {
      documentId,
      status: "needs_review",
      reviewReasons: [
        "Automated extraction could not be completed.",
        message,
        ...(extractionError.hint ? [extractionError.hint] : []),
      ],
      extractionError,
    };
  }
}

export function healDocumentRecord(item, db = null) {
  return item;
}

export async function listAccountingEntriesForUser(userId, businessId) {
  await requireMember(userId, businessId);
  const db = await getDb();
  if (!db) return inMemoryAccountingEntries.filter(e => e.businessId === businessId);
  return db.select().from(accountingEntries).where(eq(accountingEntries.businessId, businessId));
}

export async function listDocumentsForUser(userId, businessId, taskId) {
  await requireMember(userId, businessId);
  const db = await getDb();
  if (!db) {
    return inMemoryDocuments
      .filter(d => d.document.businessId === businessId && (!taskId || d.document.taskId === taskId))
      .map(item => healDocumentRecord(item))
      .sort((a, b) => new Date(b.document.createdAt).getTime() - new Date(a.document.createdAt).getTime());
  }
  const where = taskId ? and(eq(documents.businessId, businessId), eq(documents.taskId, taskId)) : eq(documents.businessId, businessId);
  const rows = await db.select({ document: documents, extraction: documentExtractions }).from(documents)
    .leftJoin(documentExtractions, eq(documents.id, documentExtractions.documentId)).where(where).orderBy(desc(documents.createdAt));
  return rows.map(r => healDocumentRecord(r, db));
}

export async function getDocumentForUser(userId, documentId) {
  const db = await getDb();
  if (!db) {
    const docEntry = inMemoryDocuments.find(d => d.document.id === documentId);
    if (!docEntry) {
      throw new Error("Document not found.");
    }
    await requireMember(userId, docEntry.document.businessId);
    const healed = healDocumentRecord(docEntry);
    return {
      document: healed.document,
      extraction: healed.extraction,
      sourceUrl: healed.document.storageUrl,
    };
  }
  const row = await db.select({ document: documents, extraction: documentExtractions }).from(documents)
    .innerJoin(businessMembers, eq(documents.businessId, businessMembers.businessId))
    .leftJoin(documentExtractions, eq(documents.id, documentExtractions.documentId))
    .where(and(eq(documents.id, documentId), eq(businessMembers.userId, userId))).limit(1);
  if (!row[0]) throw new Error("You do not have access to this document.");
  const healed = healDocumentRecord(row[0], db);
  return { ...healed, sourceUrl: await storageGetSignedUrl(healed.document.storageKey) };
}

export async function deleteInvoiceForUser(userId, documentId) {
  const numericId = Number(documentId);
  if (!numericId || isNaN(numericId)) {
    throw new HttpError(400, "Invalid document ID.");
  }

  const db = await getDb();
  if (!db) {
    const index = inMemoryDocuments.findIndex(d => d.document.id === numericId);
    if (index === -1) {
      throw new HttpError(404, "Invoice not found.");
    }
    const docEntry = inMemoryDocuments[index];
    // Check permission - verify userId owns or is member of business
    await requireMember(userId, docEntry.document.businessId);

    // Remove from inMemoryDocuments
    inMemoryDocuments.splice(index, 1);

    // Remove all related inMemoryExtractions
    for (let i = inMemoryExtractions.length - 1; i >= 0; i--) {
      if (inMemoryExtractions[i].documentId === numericId) {
        inMemoryExtractions.splice(i, 1);
      }
    }

    // Remove all related inMemoryAccountingEntries (checks both documentId and sourceDocumentId)
    for (let i = inMemoryAccountingEntries.length - 1; i >= 0; i--) {
      const e = inMemoryAccountingEntries[i];
      if (e.documentId === numericId || e.sourceDocumentId === numericId) {
        inMemoryAccountingEntries.splice(i, 1);
      }
    }

    // Remove all related inMemoryActionItems
    for (let i = inMemoryActionItems.length - 1; i >= 0; i--) {
      if (inMemoryActionItems[i].documentId === numericId) {
        inMemoryActionItems.splice(i, 1);
      }
    }

    // Remove all related inMemoryReconciliationItems
    for (let i = inMemoryReconciliationItems.length - 1; i >= 0; i--) {
      if (inMemoryReconciliationItems[i].documentId === numericId) {
        inMemoryReconciliationItems.splice(i, 1);
      }
    }

    saveStateToDisk();
    import("./weaviateVectorDb.js")
      .then((m) => m.deleteDocumentVector(numericId))
      .catch(() => {});
    return { success: true, message: "Invoice deleted successfully.", documentId: numericId };
  }

  // Database mode: Verify user has membership to the business that owns this document
  const row = await db.select({ document: documents, businessId: documents.businessId })
    .from(documents)
    .innerJoin(businessMembers, eq(documents.businessId, businessMembers.businessId))
    .where(and(eq(documents.id, numericId), eq(businessMembers.userId, userId)))
    .limit(1);

  if (!row[0]) {
    // Check if the document exists at all to return 404 vs 403
    const exists = await db.select({ id: documents.id }).from(documents).where(eq(documents.id, numericId)).limit(1);
    if (!exists[0]) {
      throw new HttpError(404, "Invoice not found.");
    }
    throw new HttpError(403, "You do not have permission to delete this invoice.");
  }

  // Delete accounting entries for this document
  await db.delete(accountingEntries).where(eq(accountingEntries.documentId, numericId));
  // Delete action items for this document
  await db.delete(actionItems).where(eq(actionItems.documentId, numericId));
  // Delete reconciliation items for this document
  await db.delete(reconciliationItems).where(eq(reconciliationItems.documentId, numericId));
  // Delete extractions first
  await db.delete(documentExtractions).where(eq(documentExtractions.documentId, numericId));
  // Delete document record
  await db.delete(documents).where(eq(documents.id, numericId));

  // Removing an invoice changes the financial position.
  await refreshFinancialSummarySafely(db, row[0].businessId, "document-delete");

  import("./weaviateVectorDb.js")
    .then((m) => m.deleteDocumentVector(numericId))
    .catch(() => {});

  return { success: true, message: "Invoice deleted successfully.", documentId: numericId };
}

export async function persistReviewedDocumentState(input) {
  const status = input.decision === "approve" ? "extracted" : "needs_review";
  await input.db.update(documentExtractions).set({
    status,
    confidenceBps: input.decision === "approve" ? 10000 : input.previousConfidenceBps,
    vendorName: input.raw.vendorName || null,
    gstin: input.raw.gstin || null,
    invoiceNumber: input.raw.invoiceNumber || null,
    invoiceDate: input.validated.invoiceDate,
    taxableValueMinor: input.validated.taxableValueMinor,
    cgstMinor: input.validated.cgstMinor,
    sgstMinor: input.validated.sgstMinor,
    igstMinor: input.validated.igstMinor,
    totalMinor: input.validated.totalMinor,
    placeOfSupply: input.raw.placeOfSupply || null,
    invoiceType: input.raw.invoiceType,
    extractedData: JSON.stringify({
      ...input.raw,
      reviewReasons: input.validated.reasons,
      userReviewed: true,
      verification: input.verification || input.raw.verification || null,
    }),
  }).where(eq(documentExtractions.documentId, input.documentId));
  await input.db.update(documents).set({
    status,
    documentType: input.documentType,
    errorMessage: input.validated.reasons.length ? input.validated.reasons.join(" ") : null,
  }).where(eq(documents.id, input.documentId));
  await resolveLinkedDocumentReviewActions(input.db, input.documentId, input.decision);
  const requirementKey = requirementKeyForDocument(input.documentType, input.raw.invoiceType);
  if (input.taskId && requirementKey) {
    await input.db.update(taskRequirements).set({ status: status === "extracted" ? "complete" : "needs_review", resolvedAt: status === "extracted" ? new Date() : null })
      .where(and(eq(taskRequirements.taskId, input.taskId), eq(taskRequirements.requirementKey, requirementKey)));
  }
  return { status, requirementKey, actionOutcome: reviewActionOutcome(input.decision) };
}

/**
 * Keeps the accounting entry for a document in step with its reviewed values.
 * Approval promotes the extraction entry to "approved"; a correction resets it
 * to "needs_review" so unreviewed figures never reach finalized reporting.
 * Idempotent: repeated approvals update the same row instead of posting twice.
 */
async function syncDocumentAccountingEntry(db, {
  businessId,
  taskId,
  documentId,
  documentType,
  raw,
  validated,
  decision,
}) {
  if (validated.totalMinor === null || validated.totalMinor === undefined) return null;
  const isCredit = documentType === "credit_note";
  const isSales = raw.invoiceType === "sales";
  const entryType = isSales ? (isCredit ? "debit" : "credit") : (isCredit ? "credit" : "debit");
  const category = isSales
    ? (isCredit ? "sales_return" : "revenue")
    : (isCredit ? "purchase_return" : "operating_expense");
  const partyName = isSales ? (raw.buyerName || raw.vendorName) : raw.vendorName;
  const accountName = isSales
    ? (partyName ? `Customer: ${partyName}` : "Customer Receivables")
    : (partyName ? `Vendor: ${partyName}` : "Commercial Vendor");
  const reviewStatus = decision === "approve" ? "approved" : "needs_review";

  const existing = await db
    .select({ id: accountingEntries.id })
    .from(accountingEntries)
    .where(eq(accountingEntries.documentId, documentId))
    .limit(1);

  if (existing[0]) {
    await db
      .update(accountingEntries)
      .set({
        entryDate: validated.invoiceDate ?? new Date(),
        accountName,
        entryType,
        amountMinor: validated.totalMinor,
        category,
        reviewStatus,
      })
      .where(eq(accountingEntries.id, existing[0].id));
    return existing[0].id;
  }

  await db.insert(accountingEntries).values({
    businessId,
    taskId: taskId ?? null,
    documentId,
    entryDate: validated.invoiceDate ?? new Date(),
    accountName,
    entryType,
    amountMinor: validated.totalMinor,
    category,
    reviewStatus,
    source: "document_extraction",
  });
  return null;
}

function buildVerificationRecord(decision, userId) {
  if (decision === "approve") {
    return {
      status: "verified_by_user",
      verifiedByUserId: userId,
      verifiedAt: new Date().toISOString(),
      reason: "A user confirmed these values against the source document.",
    };
  }
  return {
    status: "pending_user_review",
    verifiedByUserId: null,
    verifiedAt: null,
    reason: "Corrections were saved; the values are still unverified.",
  };
}

export async function reviewDocumentForUser(userId, input) {
  const detail = await getDocumentForUser(userId, input.documentId);
  if (!detail.extraction) throw new Error("This document does not have an invoice extraction to review.");
  // Correcting extracted financial values changes what was reviewed.
  if (detail.document.taskId) {
    await invalidateApprovalsForMaterialChange(
      detail.document.businessId,
      detail.document.taskId,
      "Extracted document values were corrected after the previous review.",
    );
  }
  const verification = buildVerificationRecord(input.decision, userId);
  const raw = {
    documentType: normalizeDocumentType(input.documentType) || null,
    vendorName: input.vendorName,
    vendorAddress: input.vendorAddress ?? null,
    gstin: input.gstin,
    buyerName: input.buyerName ?? null,
    buyerAddress: input.buyerAddress ?? null,
    buyerGstin: input.buyerGstin ?? null,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate,
    dueDate: input.dueDate ?? null,
    currency: input.currency ?? null,
    taxableValue: input.taxableValue,
    subtotal: input.subtotal ?? null,
    discount: input.discount ?? null,
    cgst: input.cgst,
    sgst: input.sgst,
    igst: input.igst,
    cess: input.cess ?? null,
    otherCharges: input.otherCharges ?? null,
    roundOff: input.roundOff ?? null,
    totalTax: input.totalTax ?? null,
    total: input.total,
    amountPaid: input.amountPaid ?? null,
    balanceDue: input.balanceDue ?? null,
    amounts: {
      subtotal: input.subtotal ?? null,
      discount: input.discount ?? null,
      taxable_value: input.taxableValue,
      cgst: input.cgst,
      sgst: input.sgst,
      igst: input.igst,
      cess: input.cess ?? null,
      other_charges: input.otherCharges ?? null,
      round_off: input.roundOff ?? null,
      total_tax: input.totalTax ?? null,
      grand_total: input.total,
      amount_paid: input.amountPaid ?? null,
      balance_due: input.balanceDue ?? null,
    },
    placeOfSupply: input.placeOfSupply,
    invoiceType: input.invoiceType,
    items: input.items || [],
    verification,
    reviewReasons: [],
  };
  const validated = validateExtraction(raw);
  if (input.decision === "approve" && validated.reasons.length) {
    throw new Error(`Resolve these issues before approval: ${validated.reasons.join(" ")}`);
  }
  const db = await getDb();
  if (!db) {
    const status = input.decision === "approve" ? "extracted" : "needs_review";
    const docEntry = inMemoryDocuments.find(d => d.document.id === input.documentId);
    if (docEntry) {
      docEntry.document.status = status;
      if (input.documentType) docEntry.document.documentType = documentTypeFamily(input.documentType);
      if (docEntry.extraction) {
        docEntry.extraction.status = status;
        docEntry.extraction.verification = verification;
        docEntry.extraction.confidenceBps = input.decision === "approve" ? 10000 : (docEntry.extraction.confidenceBps || 8500);
        docEntry.extraction.vendorName = raw.vendorName || null;
        docEntry.extraction.gstin = raw.gstin || null;
        docEntry.extraction.invoiceNumber = raw.invoiceNumber || null;
        docEntry.extraction.invoiceDate = validated.invoiceDate;
        docEntry.extraction.taxableValueMinor = validated.taxableValueMinor;
        docEntry.extraction.cgstMinor = validated.cgstMinor;
        docEntry.extraction.sgstMinor = validated.sgstMinor;
        docEntry.extraction.igstMinor = validated.igstMinor;
        docEntry.extraction.totalMinor = validated.totalMinor;
        docEntry.extraction.placeOfSupply = raw.placeOfSupply || null;
        docEntry.extraction.invoiceType = raw.invoiceType;
        try {
          const parsed = JSON.parse(docEntry.extraction.extractedData || "{}");
          docEntry.extraction.extractedData = JSON.stringify({
            ...parsed,
            ...raw,
            items: input.items || parsed.items || [],
            reviewReasons: validated.reasons,
            verification,
            userReviewed: true,
          });
        } catch {
          docEntry.extraction.extractedData = JSON.stringify({ ...raw, reviewReasons: validated.reasons });
        }
      }

      // Update or create corresponding accounting entry
      if (input.decision === "approve" && validated.totalMinor !== null) {
        const isCredit = docEntry.document.documentType === "credit_note";
        let entryType = raw.invoiceType === "sales"
          ? (isCredit ? "debit" : "credit")
          : (isCredit ? "credit" : "debit");
        let category = raw.invoiceType === "sales"
          ? (isCredit ? "sales_return" : "revenue")
          : (isCredit ? "purchase_return" : "operating_expense");
        let accountName = raw.invoiceType === "sales"
          ? (raw.buyerName ? `Customer: ${raw.buyerName}` : "Customer Receivables")
          : (raw.vendorName ? `Vendor: ${raw.vendorName}` : "Commercial Vendor");

        const existingEntry = inMemoryAccountingEntries.find(e => e.documentId === input.documentId);
        if (existingEntry) {
          existingEntry.entryDate = validated.invoiceDate || new Date();
          existingEntry.accountName = accountName;
          existingEntry.entryType = entryType;
          existingEntry.amountMinor = validated.totalMinor;
          existingEntry.category = category;
          existingEntry.reviewStatus = "approved";
        } else {
          inMemoryAccountingEntries.push({
            id: inMemoryAccountingEntries.length + 1,
            businessId: docEntry.document.businessId,
            taskId: docEntry.document.taskId ?? null,
            documentId: input.documentId,
            entryDate: validated.invoiceDate || new Date(),
            accountName,
            entryType,
            amountMinor: validated.totalMinor,
            category,
            reviewStatus: "approved",
            source: "document_extraction",
            createdAt: new Date(),
          });
        }
      }

      saveStateToDisk();
    }
    await audit(detail.document.businessId, userId, input.decision === "approve" ? "document.approved" : "document.corrected_needs_review", "document", String(input.documentId), detail.document.taskId ?? undefined, { reviewReasons: validated.reasons });
    return getDocumentForUser(userId, input.documentId);
  }
  const reviewedDocumentType = raw.documentType
    ? documentTypeFamily(raw.documentType)
    : detail.document.documentType;
  await persistReviewedDocumentState({
    db,
    documentId: input.documentId,
    taskId: detail.document.taskId,
    documentType: reviewedDocumentType,
    decision: input.decision,
    previousConfidenceBps: detail.extraction.confidenceBps,
    raw,
    validated,
    verification,
  });

  // Keep the ledger entry and the dashboard summary in step with the review.
  await syncDocumentAccountingEntry(db, {
    businessId: detail.document.businessId,
    taskId: detail.document.taskId,
    documentId: input.documentId,
    documentType: detail.document.documentType,
    raw,
    validated,
    decision: input.decision,
  });
  await refreshFinancialSummarySafely(db, detail.document.businessId, "document-review");

  await audit(detail.document.businessId, userId, input.decision === "approve" ? "document.approved" : "document.corrected_needs_review", "document", String(input.documentId), detail.document.taskId ?? undefined, { reviewReasons: validated.reasons });
  return getDocumentForUser(userId, input.documentId);
}

export async function prepareGstReturn(userId, taskId) {
  const task = await getTaskForUser(userId, taskId);
  if (!task || task.type !== "gst_return_preparation") throw new Error("This is not a GST return preparation task.");
  const entitlement = await checkFeatureEntitlement(task.businessId, "GST_PREPARATION");
  if (!entitlement.allowed) throw new Error(entitlement.reason);
  const db = await getDb();
  if (!db) {
    const business = await requireMember(userId, task.businessId);
    const validGstin = !!business.gstin && GSTIN_PATTERN.test(business.gstin);
    if (task.requirements) {
      const gstinReq = task.requirements.find(r => r.requirementKey === "business_gstin");
      if (gstinReq) {
        gstinReq.status = validGstin ? "complete" : "missing";
        gstinReq.resolvedAt = validGstin ? new Date() : null;
      }
    }
    const extracted = inMemoryDocuments
      .filter(d => (d.document.taskId === taskId || d.document.businessId === task.businessId) && d.extraction)
      .map(d => ({
        documentId: d.document.id,
        invoiceNumber: d.extraction.invoiceNumber,
        gstin: d.extraction.gstin,
        extractedData: d.extraction.extractedData,
        invoiceType: d.extraction.invoiceType,
        taxableValueMinor: d.extraction.taxableValueMinor,
        cgstMinor: d.extraction.cgstMinor,
        sgstMinor: d.extraction.sgstMinor,
        igstMinor: d.extraction.igstMinor,
        totalMinor: d.extraction.totalMinor,
        status: d.extraction.status,
      }));
    const workflow = deriveDocumentToGstWorkflow(extracted, task.requirements || []);
    const { preparation: calculated, preparationStatus: status, requiresReview } = workflow;
    const incompleteRequirements = workflow.incompleteRequirements.length;
    const existingIndex = inMemoryGstPreparations.findIndex(p => p.taskId === taskId);
    const prepRecord = {
      id: existingIndex >= 0 ? inMemoryGstPreparations[existingIndex].id : inMemoryGstPreparations.length + 1,
      businessId: task.businessId,
      taskId,
      periodStart: task.periodStart ?? monthBounds().start,
      periodEnd: task.periodEnd ?? monthBounds().end,
      status,
      ...calculated,
      preparedAt: new Date(),
      updatedAt: new Date(),
    };
    if (existingIndex >= 0) {
      inMemoryGstPreparations[existingIndex] = prepRecord;
    } else {
      inMemoryGstPreparations.push(prepRecord);
    }
    const memTask = inMemoryTasks.find(t => t.id === taskId);
    if (memTask) {
      memTask.status = status;
      memTask.preparedAt = new Date();
      memTask.requiresProfessionalReview = requiresReview ? 1 : 0;
      memTask.preparation = prepRecord;
    }
    if (requiresReview) {
      inMemoryActionItems.push({
        id: inMemoryActionItems.length + 1,
        businessId: task.businessId,
        taskId,
        type: "review_gst_preparation",
        title: "Review GST preparation before proceeding",
        description: `${calculated.documentsRequiringReview} document(s) and ${incompleteRequirements} checklist item(s) require attention. This return is prepared for review, not submitted.`,
        priority: "high",
        status: "open",
        createdAt: new Date(),
        resolvedAt: null,
      });
    }
    await audit(task.businessId, userId, "gst.prepared", "gstPreparation", String(taskId), taskId, { status, documentCount: extracted.length });
    return getTaskForUser(userId, taskId);
  }
  const business = await requireMember(userId, task.businessId);
  const validGstin = !!business.gstin && GSTIN_PATTERN.test(business.gstin);
  await db.update(taskRequirements).set({ status: validGstin ? "complete" : "missing", resolvedAt: validGstin ? new Date() : null })
    .where(and(eq(taskRequirements.taskId, taskId), eq(taskRequirements.requirementKey, "business_gstin")));
  const extracted = await db.select({
    documentId: documents.id,
    invoiceNumber: documentExtractions.invoiceNumber,
    gstin: documentExtractions.gstin,
    extractedData: documentExtractions.extractedData,
    invoiceType: documentExtractions.invoiceType,
    taxableValueMinor: documentExtractions.taxableValueMinor,
    cgstMinor: documentExtractions.cgstMinor,
    sgstMinor: documentExtractions.sgstMinor,
    igstMinor: documentExtractions.igstMinor,
    totalMinor: documentExtractions.totalMinor,
    status: documentExtractions.status,
  }).from(documents).innerJoin(documentExtractions, eq(documents.id, documentExtractions.documentId))
    .where(and(eq(documents.taskId, taskId), eq(documents.businessId, task.businessId)));
  const requirements = await db.select().from(taskRequirements).where(eq(taskRequirements.taskId, taskId));
  const workflow = deriveDocumentToGstWorkflow(extracted, requirements);
  const { preparation: calculated, preparationStatus: status, requiresReview } = workflow;
  const incompleteRequirements = workflow.incompleteRequirements.length;
  await db.insert(gstPreparations).values({
    businessId: task.businessId,
    taskId,
    periodStart: task.periodStart ?? monthBounds().start,
    periodEnd: task.periodEnd ?? monthBounds().end,
    status,
    ...calculated,
    preparedAt: new Date(),
  }).onDuplicateKeyUpdate({ set: { status, ...calculated, preparedAt: new Date(), updatedAt: new Date() } });
  await db.update(operationalTasks).set({ status, preparedAt: new Date(), requiresProfessionalReview: requiresReview ? 1 : 0 }).where(eq(operationalTasks.id, taskId));
  if (requiresReview) await db.insert(actionItems).values({
    businessId: task.businessId,
    taskId,
    type: "review_gst_preparation",
    title: "Review GST preparation before proceeding",
    description: `${calculated.documentsRequiringReview} document(s) and ${incompleteRequirements} checklist item(s) require attention. This return is prepared for review, not submitted.`,
    priority: "high",
  });
  await audit(task.businessId, userId, "gst.prepared", "gstPreparation", String(taskId), taskId, { status, documentCount: extracted.length });
  return getTaskForUser(userId, taskId);
}

export async function requestProfessionalReview(userId, taskId, note) {
  const task = await getTaskForUser(userId, taskId);
  if (!task) throw new Error("Task not found.");
  const db = await getDb();
  if (!db) {
    const reviewId = inMemoryReviewRequests.length + 1;
    const reviewRecord = {
      id: reviewId,
      businessId: task.businessId,
      taskId,
      requestedByUserId: userId,
      note: note ?? null,
      // Keep parity with the persisted row so approval status derivation is
      // identical in local and database modes.
      status: "requested",
      createdAt: new Date(),
    };
    inMemoryReviewRequests.push(reviewRecord);
    const memTask = inMemoryTasks.find(t => t.id === taskId);
    if (memTask) {
      memTask.status = "professional_review";
      memTask.requiresProfessionalReview = 1;
      memTask.reviewRequest = reviewRecord;
    }
    await audit(task.businessId, userId, "review.requested", "reviewRequest", String(taskId), taskId);
    return getTaskForUser(userId, taskId);
  }
  await db.insert(reviewRequests).values({ businessId: task.businessId, taskId, requestedByUserId: userId, note: note ?? null });
  await db.update(operationalTasks).set({ status: "professional_review", requiresProfessionalReview: 1 }).where(eq(operationalTasks.id, taskId));
  await audit(task.businessId, userId, "review.requested", "reviewRequest", String(taskId), taskId);
  return getTaskForUser(userId, taskId);
}

/**
 * A user may mark a fully prepared return as waiting for an authorized submission
 * flow. This state deliberately does not assert that any government portal has
 * received or accepted a filing.
 */
export async function markGstSubmissionPending(userId, taskId) {
  void userId;
  void taskId;
  throw new Error("Direct submission handoff is disabled. Request and obtain independent approval before an authorized provider can dispatch a GST return.");
}

export async function requestAuthorizedGstSubmission(userId, input) {
  const task = await getTaskForUser(userId, input.taskId);
  if (!task) throw new Error("Task not found.");
  const db = await getDb();
  // A professional approval is what unlocks the authorization step; a request
  // is still not a filing, and the next control is a separate workspace admin.
  const { getCurrentCaApproval } = await import("./caManagement.js");
  const approvalState = await getCurrentCaApproval(db, task);
  const gate = authorizedSubmissionGate(task, task.preparation, approvalState);
  if (!gate.allowed) throw new Error(gate.reason);
  if (!db) {
    const existing = inMemoryGstSubmissions.find(s => s.taskId === input.taskId && s.status !== "cancelled");
    if (existing && ["awaiting_review", "approved", "dispatching", "submitted"].includes(existing.status)) {
      throw new Error("This GST preparation already has an active authorized submission request.");
    }
    const idempotencyKey = `gst-${input.taskId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const subRecord = {
      id: inMemoryGstSubmissions.length + 1,
      businessId: task.businessId,
      taskId: input.taskId,
      requestedByUserId: userId,
      requesterNote: input.note || null,
      status: "awaiting_review",
      idempotencyKey,
      createdAt: new Date(),
    };
    inMemoryGstSubmissions.push(subRecord);
    const memTask = inMemoryTasks.find(t => t.id === input.taskId);
    if (memTask) {
      memTask.submissionRequest = subRecord;
    }
    inMemoryActionItems.push({
      id: inMemoryActionItems.length + 1,
      businessId: task.businessId,
      taskId: input.taskId,
      type: "professional_review",
      title: "Approve authorized GST submission request",
      description: "A different workspace administrator must approve this prepared return before any authorized provider dispatch can be attempted.",
      priority: "high",
      status: "open",
      createdAt: new Date(),
      resolvedAt: null,
    });
    await audit(task.businessId, userId, "gst.authorized_submission_requested", "gstSubmissionRequest", String(subRecord.id), input.taskId, { assertion: "review_requested_not_submitted", idempotencyKey });
    return getTaskForUser(userId, input.taskId);
  }
  const existing = await db.select().from(gstSubmissionRequests).where(and(eq(gstSubmissionRequests.taskId, input.taskId), ne(gstSubmissionRequests.status, "cancelled"))).orderBy(desc(gstSubmissionRequests.createdAt), desc(gstSubmissionRequests.id)).limit(1);
  if (existing[0] && ["awaiting_review", "approved", "dispatching", "submitted"].includes(existing[0].status)) throw new Error("This GST preparation already has an active authorized submission request.");
  const idempotencyKey = `gst-${input.taskId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const inserted = await db.insert(gstSubmissionRequests).values({ businessId: task.businessId, taskId: input.taskId, requestedByUserId: userId, requesterNote: input.note || null, idempotencyKey }).$returningId();
  const requestId = inserted[0]?.id;
  await db.insert(actionItems).values({ businessId: task.businessId, taskId: input.taskId, type: "professional_review", title: "Approve authorized GST submission request", description: "A different workspace administrator must approve this prepared return before any authorized provider dispatch can be attempted.", priority: "high" });
  await audit(task.businessId, userId, "gst.authorized_submission_requested", "gstSubmissionRequest", requestId ? String(requestId) : undefined, input.taskId, { assertion: "review_requested_not_submitted", idempotencyKey });
  return getTaskForUser(userId, input.taskId);
}

export async function approveAuthorizedGstSubmission(userId, input) {
  const task = await getTaskForUser(userId, input.taskId);
  if (!task) throw new Error("Task not found.");
  const db = await getDb();

  // Execution authorization may only rest on a currently valid professional
  // approval where one is required or has ever been recorded. An approval
  // invalidated by changed evidence always blocks this step.
  const { getCurrentCaApproval } = await import("./caManagement.js");
  const approvalState = await getCurrentCaApproval(db, task);
  const approvalIsRelevant = Boolean(task.requiresProfessionalReview) || Boolean(approvalState.approval);
  if (approvalIsRelevant && !approvalState.valid) {
    throw new Error(approvalState.reason || "A current, valid professional approval is required before execution can be authorized.");
  }

  if (!db) {
    const request = inMemoryGstSubmissions.find(s => s.taskId === input.taskId);
    if (!request) throw new Error("No authorized submission request is awaiting review.");
    const approval = canIndependentlyApproveSubmission({ workspaceRole: task.workspaceRole, requestedByUserId: request.requestedByUserId, reviewerUserId: userId, status: request.status });
    if (!approval.allowed) throw new Error(approval.reason);
    const approvedAt = new Date();
    request.status = "approved";
    request.approvedByUserId = userId;
    request.reviewerNote = input.reviewerNote || null;
    request.approvedAt = approvedAt;
    const memTask = inMemoryTasks.find(t => t.id === input.taskId);
    if (memTask) {
      memTask.status = "submission_pending";
      memTask.submissionRequest = request;
    }
    const memPrep = inMemoryGstPreparations.find(p => p.taskId === input.taskId);
    if (memPrep) {
      memPrep.status = "submission_pending";
    }
    const action = inMemoryActionItems.find(a => a.taskId === input.taskId && a.type === "professional_review" && a.status === "open");
    if (action) {
      action.status = "resolved";
      action.resolvedAt = approvedAt;
    }
    await audit(task.businessId, userId, "gst.authorized_submission_approved", "gstSubmissionRequest", String(request.id), input.taskId, { assertion: "approved_waiting_for_configured_provider" });
    await notifyApproval(request.id, request.requestedByUserId);
    return getTaskForUser(userId, input.taskId);
  }
  const request = await db.select().from(gstSubmissionRequests).where(eq(gstSubmissionRequests.taskId, input.taskId)).orderBy(desc(gstSubmissionRequests.createdAt), desc(gstSubmissionRequests.id)).limit(1);
  if (!request[0]) throw new Error("No authorized submission request is awaiting review.");
  const approval = canIndependentlyApproveSubmission({ workspaceRole: task.workspaceRole, requestedByUserId: request[0].requestedByUserId, reviewerUserId: userId, status: request[0].status });
  if (!approval.allowed) throw new Error(approval.reason);
  const approvedAt = new Date();
  await db.update(gstSubmissionRequests).set({ status: "approved", approvedByUserId: userId, reviewerNote: input.reviewerNote, approvedAt }).where(eq(gstSubmissionRequests.id, request[0].id));
  await db.update(operationalTasks).set({ status: "submission_pending" }).where(eq(operationalTasks.id, input.taskId));
  await db.update(gstPreparations).set({ status: "submission_pending" }).where(eq(gstPreparations.taskId, input.taskId));
  await db.update(actionItems).set({ status: "resolved", resolvedAt: approvedAt }).where(and(eq(actionItems.taskId, input.taskId), eq(actionItems.type, "professional_review"), eq(actionItems.status, "open")));
  await audit(task.businessId, userId, "gst.authorized_submission_approved", "gstSubmissionRequest", String(request[0].id), input.taskId, { assertion: "approved_waiting_for_configured_provider" });
  await notifyApproval(request[0].id, request[0].requestedByUserId);
  return getTaskForUser(userId, input.taskId);
}

/**
 * This intentionally has no user-facing procedure. A future authorized GST
 * integration must call it only after receiving a verifiable official receipt.
 */
export async function beginAuthorizedGstProviderDispatch(actorUserId, taskId, providerName) {
  if (!providerName.trim()) throw new Error("An authorized provider name is required.");
  const task = await getTaskForUser(actorUserId, taskId);
  if (!task || task.status !== "submission_pending") throw new Error("Only an independently approved preparation can be dispatched to an authorized provider.");
  const db = await getDb();
  if (!db) {
    const request = inMemoryGstSubmissions.find(s => s.taskId === taskId);
    if (!request || request.status !== "approved") throw new Error("A currently approved submission request is required before provider dispatch.");
    request.status = "dispatching";
    request.providerName = providerName.trim();
    request.dispatchedAt = new Date();
    await audit(task.businessId, actorUserId, "gst.provider_dispatch_started", "gstSubmissionRequest", String(request.id), taskId, { providerName: providerName.trim(), idempotencyKey: request.idempotencyKey });
    return request.idempotencyKey;
  }
  const request = await db.select().from(gstSubmissionRequests).where(eq(gstSubmissionRequests.taskId, taskId)).orderBy(desc(gstSubmissionRequests.createdAt), desc(gstSubmissionRequests.id)).limit(1);
  if (!request[0] || request[0].status !== "approved") throw new Error("A currently approved submission request is required before provider dispatch.");
  const dispatchedAt = new Date();
  await db.update(gstSubmissionRequests).set({ status: "dispatching", providerName: providerName.trim(), dispatchedAt }).where(eq(gstSubmissionRequests.id, request[0].id));
  await audit(task.businessId, actorUserId, "gst.provider_dispatch_started", "gstSubmissionRequest", String(request[0].id), taskId, { providerName: providerName.trim(), idempotencyKey: request[0].idempotencyKey });
  return request[0].idempotencyKey;
}

/**
 * Server-only provider callback boundary for a rejected or failed dispatch. It
 * deliberately leaves the preparation out of `submitted`; a new independent
 * review request is required before a future provider attempt.
 */
export async function recordAuthorizedGstProviderFailure(actorUserId, taskId, failureCode) {
  const safeCode = normalizeProviderFailureCode(failureCode);
  if (!safeCode) throw new Error("A provider failure code is required.");
  const task = await getTaskForUser(actorUserId, taskId);
  if (!task || task.status !== "submission_pending") throw new Error("Only a pending authorized submission can record a provider failure.");
  const db = await getDb();
  if (!db) {
    const request = inMemoryGstSubmissions.find(s => s.taskId === taskId);
    if (!request || request.status !== "dispatching" || !request.providerName) throw new Error("A provider dispatch must be active before its failure can be recorded.");
    request.status = "failed";
    request.failureCode = safeCode;
    const memTask = inMemoryTasks.find(t => t.id === taskId);
    if (memTask) memTask.status = "prepared";
    const memPrep = inMemoryGstPreparations.find(p => p.taskId === taskId);
    if (memPrep) memPrep.status = "prepared";
    await audit(task.businessId, actorUserId, "gst.provider_dispatch_failed", "gstSubmissionRequest", String(request.id), taskId, { providerName: request.providerName, failureCode: safeCode, assertion: "not_submitted" });
    return getTaskForUser(actorUserId, taskId);
  }
  const request = await db.select().from(gstSubmissionRequests).where(eq(gstSubmissionRequests.taskId, taskId)).orderBy(desc(gstSubmissionRequests.createdAt), desc(gstSubmissionRequests.id)).limit(1);
  if (!request[0] || request[0].status !== "dispatching" || !request[0].providerName) throw new Error("A provider dispatch must be active before its failure can be recorded.");
  await db.update(gstSubmissionRequests).set({ status: "failed", failureCode: safeCode }).where(eq(gstSubmissionRequests.id, request[0].id));
  await db.update(operationalTasks).set({ status: "prepared" }).where(eq(operationalTasks.id, taskId));
  await db.update(gstPreparations).set({ status: "prepared" }).where(eq(gstPreparations.taskId, taskId));
  await audit(task.businessId, actorUserId, "gst.provider_dispatch_failed", "gstSubmissionRequest", String(request[0].id), taskId, { providerName: request[0].providerName, failureCode: safeCode, assertion: "not_submitted" });
  return getTaskForUser(actorUserId, taskId);
}

export async function recordOfficialGstSubmission(actorUserId, taskId, officialReference) {
  if (!officialReference.trim()) throw new Error("An official submission reference is required.");
  const task = await getTaskForUser(actorUserId, taskId);
  if (!task || task.status !== "submission_pending") {
    throw new Error("Only a preparation awaiting authorized submission can be confirmed as submitted.");
  }
  const db = await getDb();
  if (!db) {
    const request = inMemoryGstSubmissions.find(s => s.taskId === taskId);
    if (!request || request.status !== "dispatching" || !request.providerName) throw new Error("An authorized provider dispatch must be recorded before an official submission can be confirmed.");
    const submittedAt = new Date();
    const memTask = inMemoryTasks.find(t => t.id === taskId);
    if (memTask) {
      memTask.status = "submitted";
      memTask.submittedAt = submittedAt;
    }
    const memPrep = inMemoryGstPreparations.find(p => p.taskId === taskId);
    if (memPrep) {
      memPrep.status = "submitted";
      memPrep.submittedAt = submittedAt;
      memPrep.officialReference = officialReference.trim();
    }
    request.status = "submitted";
    request.providerSubmissionId = officialReference.trim();
    request.submittedAt = submittedAt;
    await audit(task.businessId, actorUserId, "gst.official_submission_recorded", "gstPreparation", String(taskId), taskId, { officialReference: officialReference.trim(), source: "authorized_integration_only", providerName: request.providerName });
    return getTaskForUser(actorUserId, taskId);
  }
  const request = await db.select().from(gstSubmissionRequests).where(eq(gstSubmissionRequests.taskId, taskId)).orderBy(desc(gstSubmissionRequests.createdAt), desc(gstSubmissionRequests.id)).limit(1);
  if (!request[0] || request[0].status !== "dispatching" || !request[0].providerName) throw new Error("An authorized provider dispatch must be recorded before an official submission can be confirmed.");
  const submittedAt = new Date();
  await db.update(operationalTasks).set({ status: "submitted", submittedAt }).where(eq(operationalTasks.id, taskId));
  await db.update(gstPreparations).set({ status: "submitted", submittedAt, officialReference: officialReference.trim() }).where(eq(gstPreparations.taskId, taskId));
  await db.update(gstSubmissionRequests).set({ status: "submitted", providerSubmissionId: officialReference.trim(), submittedAt }).where(eq(gstSubmissionRequests.id, request[0].id));
  await audit(task.businessId, actorUserId, "gst.official_submission_recorded", "gstPreparation", String(taskId), taskId, { officialReference: officialReference.trim(), source: "authorized_integration_only", providerName: request[0].providerName });
  return getTaskForUser(actorUserId, taskId);
}

export function buildGstReconciliationItems(rows, missingRequirements) {
  const seen = new Set();
  const items = [];
  for (const row of rows) {
    const reference = row.invoiceNumber || `Document ${row.documentId}`;
    let reviewReasons = [];
    try { reviewReasons = JSON.parse(row.extractedData).reviewReasons ?? []; } catch { reviewReasons = ["Extraction payload could not be read."]; }
    const key = row.gstin && row.invoiceNumber ? `${row.gstin}:${row.invoiceNumber}` : "";
    if (row.status !== "extracted") items.push({ documentId: row.documentId, status: "needs_review", itemType: "invoice", reference, reason: "Document extraction requires review before reconciliation." });
    else if (reviewReasons.some(reason => reason.toLowerCase().includes("does not match"))) items.push({ documentId: row.documentId, status: "mismatch", itemType: "invoice", reference, reason: "Document totals or GST components are inconsistent." });
    else if (!key) items.push({ documentId: row.documentId, status: "needs_review", itemType: "invoice", reference, reason: "Invoice identifier or GSTIN is incomplete." });
    else if (seen.has(key)) items.push({ documentId: row.documentId, status: "duplicate", itemType: "invoice", reference, reason: "Another extracted invoice uses the same GSTIN and invoice number." });
    else { seen.add(key); items.push({ documentId: row.documentId, status: "matched", itemType: "invoice", reference, reason: "Internally consistent source record; external GST-data reconciliation is not connected." }); }
  }
  missingRequirements.forEach(requirement => items.push({ documentId: null, status: "missing", itemType: "requirement", reference: requirement.label, reason: "Required source information is still missing." }));
  return items;
}

export function deriveDocumentToGstWorkflow(rows, requirements) {
  const preparation = calculateGstPreparation(rows);
  const incompleteRequirements = requirements.filter(requirement => requirement.status !== "complete" && requirement.status !== "skipped");
  const requiresReview = preparation.documentsRequiringReview > 0 || incompleteRequirements.length > 0 || rows.length === 0;
  const preparationStatus = requiresReview ? "needs_review" : "prepared";
  const reconciliationItems = buildGstReconciliationItems(rows, incompleteRequirements.map(requirement => ({ label: requirement.label })));
  const reconciliationStatus = reconciliationItems.some(item => item.status !== "matched") ? "needs_review" : "ready_for_review";
  return { preparation, incompleteRequirements, requiresReview, preparationStatus, reconciliationItems, reconciliationStatus };
}

/**
 * Cash reconciliation currently stages verifiable statement evidence only. It
 * must not infer balances, transactions, categories, or matches until a
 * dedicated authorized extraction or bank-data connector is available.
 */
export function deriveCashIntakeReconciliation(rows, requirements) {
  const statements = rows.filter(row => row.documentType === "bank_statement");
  const items = [];
  if (!statements.length) {
    items.push({ documentId: null, status: "missing", itemType: "bank_statement", reference: "Bank statement", reason: "A source statement is required before cash reconciliation can be prepared." });
  }
  statements.forEach(statement => items.push({
    documentId: statement.documentId,
    status: "needs_review",
    itemType: "bank_statement",
    reference: statement.originalName,
    reason: "Statement intake is staged as source evidence. Transaction extraction and cash matching are not activated, so no financial values or matches have been inferred.",
  }));
  requirements.filter(requirement => requirement.status !== "complete" && requirement.status !== "skipped")
    .filter(requirement => requirement.label !== "Bank statement")
    .forEach(requirement => items.push({ documentId: null, status: "missing", itemType: "requirement", reference: requirement.label, reason: "Required source information is still missing." }));
  return { items, reconciliationStatus: statements.length ? "needs_review" : "collecting" };
}

export async function prepareCashReconciliation(userId, taskId) {
  const task = await getTaskForUser(userId, taskId);
  if (!task || task.type !== "cash_reconciliation") throw new Error("This is not a cash-reconciliation task.");
  const db = await getDb();
  if (!db) {
    const statementRows = inMemoryDocuments
      .filter(d => d.document.taskId === taskId && d.document.businessId === task.businessId)
      .map(d => ({
        documentId: d.document.id,
        originalName: d.document.originalName,
        documentType: d.document.documentType,
        status: d.document.status,
      }));
    const workflow = deriveCashIntakeReconciliation(statementRows, task.requirements || []);
    for (let i = inMemoryReconciliationItems.length - 1; i >= 0; i--) {
      if (inMemoryReconciliationItems[i].taskId === taskId && inMemoryReconciliationItems[i].status !== "resolved" && inMemoryReconciliationItems[i].status !== "ignored") {
        inMemoryReconciliationItems.splice(i, 1);
      }
    }
    for (const item of workflow.items) {
      inMemoryReconciliationItems.push({
        id: inMemoryReconciliationItems.length + 1,
        businessId: task.businessId,
        taskId,
        ...item,
        status: item.status || "open",
        createdAt: new Date(),
      });
    }
    for (const a of inMemoryActionItems) {
      if (a.taskId === taskId && a.type === "review_reconciliation" && a.status === "open") {
        a.status = "resolved";
        a.resolvedAt = new Date();
      }
    }
    if (statementRows.some(row => row.documentType === "bank_statement")) {
      inMemoryActionItems.push({
        id: inMemoryActionItems.length + 1,
        businessId: task.businessId,
        taskId,
        type: "review_reconciliation",
        title: "Review bank-statement intake before cash matching",
        description: "The statement is securely staged as evidence. Transaction-level extraction and matching are not activated, so this workflow cannot assert a cash balance or completed reconciliation.",
        priority: "high",
        status: "open",
        createdAt: new Date(),
      });
    }
    const memTask = inMemoryTasks.find(t => t.id === taskId);
    if (memTask) {
      memTask.status = workflow.reconciliationStatus;
      memTask.preparedAt = new Date();
      memTask.requiresProfessionalReview = 1;
    }
    await audit(task.businessId, userId, "cash_reconciliation.intake_prepared", "operationalTask", String(taskId), taskId, { statementCount: statementRows.length, assertion: "no_transaction_values_inferred" });
    return listReconciliationForUser(userId, taskId);
  }
  const statementRows = await db.select({ documentId: documents.id, originalName: documents.originalName, documentType: documents.documentType, status: documents.status })
    .from(documents).where(and(eq(documents.taskId, taskId), eq(documents.businessId, task.businessId)));
  const workflow = deriveCashIntakeReconciliation(statementRows, task.requirements);
  await db.delete(reconciliationItems).where(and(eq(reconciliationItems.taskId, taskId), ne(reconciliationItems.status, "resolved"), ne(reconciliationItems.status, "ignored")));
  if (workflow.items.length) await db.insert(reconciliationItems).values(workflow.items.map(item => ({ businessId: task.businessId, taskId, ...item })));
  await db.update(actionItems).set({ status: "resolved", resolvedAt: new Date() })
    .where(and(eq(actionItems.taskId, taskId), eq(actionItems.type, "review_reconciliation"), eq(actionItems.status, "open")));
  if (statementRows.some(row => row.documentType === "bank_statement")) await db.insert(actionItems).values({
    businessId: task.businessId,
    taskId,
    type: "review_reconciliation",
    title: "Review bank-statement intake before cash matching",
    description: "The statement is securely staged as evidence. Transaction-level extraction and matching are not activated, so this workflow cannot assert a cash balance or completed reconciliation.",
    priority: "high",
  });
  await db.update(operationalTasks).set({ status: workflow.reconciliationStatus, preparedAt: new Date(), requiresProfessionalReview: 1 }).where(eq(operationalTasks.id, taskId));
  await audit(task.businessId, userId, "cash_reconciliation.intake_prepared", "operationalTask", String(taskId), taskId, { statementCount: statementRows.length, assertion: "no_transaction_values_inferred" });
  return listReconciliationForUser(userId, taskId);
}

export async function reconcileGstTask(userId, taskId) {
  const task = await getTaskForUser(userId, taskId);
  if (!task || !["gst_return_preparation", "gst_reconciliation"].includes(task.type)) throw new Error("This task does not support GST reconciliation.");
  const entitlement = await checkFeatureEntitlement(task.businessId, "ADVANCED_RECONCILIATION");
  if (!entitlement.allowed) throw new Error(entitlement.reason);
  const db = await getDb();
  if (!db) {
    const rows = inMemoryDocuments
      .filter(d => (d.document.taskId === taskId || d.document.businessId === task.businessId) && d.extraction)
      .map(d => ({
        documentId: d.document.id,
        invoiceNumber: d.extraction.invoiceNumber,
        gstin: d.extraction.gstin,
        status: d.extraction.status,
        extractedData: d.extraction.extractedData,
        invoiceType: d.extraction.invoiceType,
        taxableValueMinor: d.extraction.taxableValueMinor,
        cgstMinor: d.extraction.cgstMinor,
        sgstMinor: d.extraction.sgstMinor,
        igstMinor: d.extraction.igstMinor,
        totalMinor: d.extraction.totalMinor,
      }));
    const workflow = deriveDocumentToGstWorkflow(rows, task.requirements || []);
    const items = workflow.reconciliationItems;
    for (let i = inMemoryReconciliationItems.length - 1; i >= 0; i--) {
      if (inMemoryReconciliationItems[i].taskId === taskId && inMemoryReconciliationItems[i].status !== "resolved" && inMemoryReconciliationItems[i].status !== "ignored") {
        inMemoryReconciliationItems.splice(i, 1);
      }
    }
    for (const item of items) {
      inMemoryReconciliationItems.push({
        id: inMemoryReconciliationItems.length + 1,
        businessId: task.businessId,
        taskId,
        ...item,
        status: item.status || "open",
        createdAt: new Date(),
      });
    }
    const memTask = inMemoryTasks.find(t => t.id === taskId);
    if (memTask) {
      memTask.status = workflow.reconciliationStatus;
    }
    await audit(task.businessId, userId, "gst.reconciled", "operationalTask", String(taskId), taskId, { generatedItems: items.length });
    return listReconciliationForUser(userId, taskId);
  }
  const rows = await db.select({ documentId: documents.id, invoiceNumber: documentExtractions.invoiceNumber, gstin: documentExtractions.gstin, status: documentExtractions.status, extractedData: documentExtractions.extractedData, invoiceType: documentExtractions.invoiceType, taxableValueMinor: documentExtractions.taxableValueMinor, cgstMinor: documentExtractions.cgstMinor, sgstMinor: documentExtractions.sgstMinor, igstMinor: documentExtractions.igstMinor, totalMinor: documentExtractions.totalMinor })
    .from(documents).innerJoin(documentExtractions, eq(documents.id, documentExtractions.documentId)).where(eq(documents.taskId, taskId));
  const workflow = deriveDocumentToGstWorkflow(rows, task.requirements);
  const items = workflow.reconciliationItems;
  await db.delete(reconciliationItems).where(and(eq(reconciliationItems.taskId, taskId), ne(reconciliationItems.status, "resolved"), ne(reconciliationItems.status, "ignored")));
  if (items.length) await db.insert(reconciliationItems).values(items.map(item => ({ businessId: task.businessId, taskId, ...item })));
  await db.update(operationalTasks).set({ status: workflow.reconciliationStatus }).where(eq(operationalTasks.id, taskId));
  await audit(task.businessId, userId, "gst.reconciled", "operationalTask", String(taskId), taskId, { generatedItems: items.length });
  return listReconciliationForUser(userId, taskId);
}

export async function listReconciliationForUser(userId, taskId) {
  const task = await getTaskForUser(userId, taskId);
  if (!task) throw new Error("Task not found.");
  const db = await getDb();
  if (!db) {
    return inMemoryReconciliationItems.filter(r => r.taskId === taskId);
  }
  return db.select().from(reconciliationItems).where(eq(reconciliationItems.taskId, taskId)).orderBy(desc(reconciliationItems.createdAt));
}

export async function resolveReconciliationItem(userId, input) {
  const db = await getDb();
  if (!db) {
    const item = inMemoryReconciliationItems.find(r => r.id === input.reconciliationId);
    if (!item) throw new Error("Reconciliation item not found.");
    await requireMember(userId, item.businessId);
    item.status = input.resolution;
    item.resolvedByUserId = userId;
    item.resolvedAt = new Date();
    await audit(item.businessId, userId, `reconciliation.${input.resolution}`, "reconciliationItem", String(input.reconciliationId), item.taskId ?? undefined);
    return { success: true };
  }
  const item = await db.select({ item: reconciliationItems }).from(reconciliationItems)
    .innerJoin(businessMembers, eq(reconciliationItems.businessId, businessMembers.businessId))
    .where(and(eq(reconciliationItems.id, input.reconciliationId), eq(businessMembers.userId, userId))).limit(1);
  if (!item[0]) throw new Error("You do not have access to this reconciliation item.");
  await db.update(reconciliationItems).set({ status: input.resolution, resolvedByUserId: userId, resolvedAt: new Date() }).where(eq(reconciliationItems.id, input.reconciliationId));
  await audit(item[0].item.businessId, userId, `reconciliation.${input.resolution}`, "reconciliationItem", String(input.reconciliationId), item[0].item.taskId ?? undefined);
  return { success: true };
}
