import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { HttpError } from "../shared/_core/errors.js";
import {
  actionItems,
  adminAuditEvents,
  auditEvents,
  businesses,
  caAssignments,
  caAuditObservations,
  caProfiles,
  documentExtractions,
  documents,
  gstPreparations,
  operationalTasks,
  reviewRequests,
  taskRequirements,
  users,
} from "../drizzle/schema.js";
import { getDb, inMemoryBusinesses } from "./db.js";
import {
  getCaApprovalQueue,
  getCaProfileForUser,
  inMemoryCaAssignments,
  inMemoryCaObservations,
} from "./caManagement.js";
import { inMemoryCaProfiles } from "./caAuth.js";
import { getStatutoryComplianceCalendar } from "./caEngine.js";
import { inMemoryAdminAuditEvents } from "./services/adminPlatformService.js";

export const caClientQuerySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  compliance: z.enum(["all", "needs_attention", "on_track", "no_activity"]).optional().default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export const caTaskQuerySchema = z.object({
  status: z.enum([
    "all",
    "pending",
    "in_progress",
    "awaiting_documents",
    "under_review",
    "approved",
    "rejected",
    "completed",
  ]).optional().default("all"),
  businessId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(120).optional().default(""),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export const caClientRequestSchema = z.object({
  businessId: z.number().int().positive(),
  taskId: z.number().int().positive().optional(),
  type: z.enum(["missing_information", "review_document", "review_reconciliation"]).default("missing_information"),
  title: z.string().trim().min(5).max(200),
  description: z.string().trim().min(10).max(2000),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
});

export const caProfileUpdateSchema = z
  .object({
    phone: z.string().trim().max(32).nullable().optional(),
    firmName: z.string().trim().max(160).nullable().optional(),
    specialization: z.string().trim().max(200).optional(),
    bio: z.string().max(1000).nullable().optional(),
  })
  .refine(value => Object.keys(value).length > 0, "Provide at least one field to update.");

const STATUS_BUCKETS = {
  pending: ["awaiting_ca_review"],
  in_progress: ["under_ca_review"],
  awaiting_documents: ["changes_requested"],
  under_review: ["awaiting_ca_review", "under_ca_review"],
  approved: ["approved", "awaiting_client_authorization", "authorized_for_execution"],
  rejected: ["rejected"],
  completed: ["submitted", "completed"],
};

const OPEN_TASK_STATUSES = [
  "intake",
  "collecting",
  "processing",
  "needs_review",
  "ready_for_review",
  "professional_review",
  "prepared",
  "submission_pending",
  "blocked",
];

function memoryProfile(userId) {
  return inMemoryCaProfiles.find(profile => Number(profile.userId) === Number(userId)) ?? null;
}

function memoryAssignments(caUserId) {
  return inMemoryCaAssignments.filter(
    assignment => Number(assignment.caUserId) === Number(caUserId) && assignment.status === "active",
  );
}

async function activeAssignments(caUserId) {
  const db = await getDb();
  if (!db) return memoryAssignments(caUserId).map(row => ({ businessId: row.businessId }));
  return db
    .select({ businessId: caAssignments.businessId })
    .from(caAssignments)
    .where(and(eq(caAssignments.caUserId, caUserId), eq(caAssignments.status, "active")));
}

async function assertAssigned(caUserId, businessId, { requireVerified = false } = {}) {
  const db = await getDb();
  const profile = await getCaProfileForUser(caUserId);
  if (!profile) throw new HttpError(403, "A verified Chartered Accountant profile is required for this action.");
  if (profile.status !== "active") {
    throw new HttpError(403, `This professional profile is ${profile.status} and cannot access client records.`);
  }
  if (requireVerified && !profile.verifiedAt) {
    throw new HttpError(403, "Manual professional verification has not been recorded for this account.");
  }
  const assignments = await activeAssignments(caUserId);
  const assigned = assignments.some(row => Number(row.businessId) === Number(businessId));
  if (!assigned) {
    throw new HttpError(403, "You are not assigned to this business workspace.");
  }
  return { profile, db };
}

function complianceState({ openRequirements, needsAttentionTasks, totalTasks }) {
  if (totalTasks === 0) return "no_activity";
  if (openRequirements > 0 || needsAttentionTasks > 0) return "needs_attention";
  return "on_track";
}

function upcomingDeadlines(limit = 4) {
  try {
    const calendar = getStatutoryComplianceCalendar();
    return calendar
      .filter(item => Number(item.daysRemaining) <= 45)
      .sort((a, b) => Number(a.daysRemaining) - Number(b.daysRemaining))
      .slice(0, limit)
      .map(item => ({
        id: item.id,
        title: item.title,
        category: item.category,
        dueDate: item.dueDate,
        status: item.status,
        daysRemaining: item.daysRemaining,
        statutoryReference: item.applicableSection,
      }));
  } catch {
    return [];
  }
}

/**
 * Everything on the CA landing page is derived from persisted assignments,
 * tasks, requirements and review observations.
 */
export async function getCaDashboard(caUserId) {
  const profile = await getCaProfileForUser(caUserId);
  if (!profile) {
    throw new HttpError(403, "A Chartered Accountant profile is required to open the CA portal.");
  }

  const assignments = await activeAssignments(caUserId);
  const businessIds = assignments.map(row => Number(row.businessId));
  const queue = await getCaApprovalQueue(caUserId, { limit: 200 });
  const counts = queue.counts ?? {};
  const db = await getDb();

  let openRequirements = 0;
  let totalTasks = 0;
  let completedReviewCount = 0;
  let recentActivity = [];
  let businessRows = [];

  if (db) {
    if (businessIds.length > 0) {
      const [reqCount] = await db
        .select({ count: sql`count(*)` })
        .from(taskRequirements)
        .innerJoin(operationalTasks, eq(taskRequirements.taskId, operationalTasks.id))
        .where(and(
          inArray(operationalTasks.businessId, businessIds),
          inArray(taskRequirements.status, ["missing", "needs_review"]),
        ));
      openRequirements = Number(reqCount?.count || 0);

      const [taskCount] = await db
        .select({ count: sql`count(*)` })
        .from(operationalTasks)
        .where(inArray(operationalTasks.businessId, businessIds));
      totalTasks = Number(taskCount?.count || 0);

      businessRows = await db
        .select({ id: businesses.id, name: businesses.name, status: businesses.status, gstin: businesses.gstin })
        .from(businesses)
        .where(inArray(businesses.id, businessIds));
    }

    const [reviewCount] = await db
      .select({ count: sql`count(*)` })
      .from(caAuditObservations)
      .where(eq(caAuditObservations.caUserId, caUserId));
    completedReviewCount = Number(reviewCount?.count || 0);

    recentActivity = await db
      .select({ event: adminAuditEvents })
      .from(adminAuditEvents)
      .where(eq(adminAuditEvents.actorUserId, caUserId))
      .orderBy(desc(adminAuditEvents.createdAt))
      .limit(8);
  } else {
    const operations = await import("./operations.js");
    const assignedTasks = operations.inMemoryTasks.filter(task => businessIds.includes(Number(task.businessId)));
    totalTasks = assignedTasks.length;
    openRequirements = assignedTasks.reduce((sum, task) => {
      const requirements = task.requirements ?? [];
      return sum + requirements.filter(req => ["missing", "needs_review"].includes(req.status)).length;
    }, 0);
    completedReviewCount = inMemoryCaObservations.filter(row => Number(row.caUserId) === Number(caUserId)).length;
    businessRows = inMemoryBusinesses.filter(biz => businessIds.includes(Number(biz.id)));
    recentActivity = inMemoryAdminAuditEvents
      .filter(entry => Number(entry.event.actorUserId) === Number(caUserId))
      .slice(0, 8);
  }

  const activeClients = businessRows.filter(row => (row.status ?? "active") === "active").length;
  const attentionCount =
    (counts.approval_invalidated || 0)
    + (counts.changes_requested || 0)
    + (counts.awaiting_ca_review || 0);

  const recentReviews = (queue.items ?? [])
    .filter(item => item.lastReviewAt)
    .sort((a, b) => new Date(b.lastReviewAt) - new Date(a.lastReviewAt))
    .slice(0, 5)
    .map(item => ({
      taskId: item.taskId,
      businessId: item.businessId,
      businessName: item.businessName,
      title: item.title,
      decision: item.lastDecision,
      reviewedAt: item.lastReviewAt,
      approvalStatus: item.approvalStatus,
      approvalStatusLabel: item.approvalStatusLabel,
      evidenceReference: item.evidenceReference,
    }));

  return {
    // Kept for existing consumers of the dashboard endpoint.
    assignedBusinessesCount: businessIds.length,
    pendingReviewsCount: (counts.awaiting_ca_review || 0) + (counts.under_ca_review || 0),
    completedReviewsCount: completedReviewCount,
    totalGstSubmissionsInQueue: counts.submitted || 0,
    caProfile: profile,

    assignedBusinesses: businessIds.length,
    activeClients,
    pendingReviews: (counts.awaiting_ca_review || 0) + (counts.under_ca_review || 0),
    completedReviews: completedReviewCount,
    tasksRequiringAttention: attentionCount,
    invalidatedApprovals: counts.approval_invalidated || 0,
    openRequirements,
    totalTasks,
    verification: {
      verified: Boolean(profile.verifiedAt),
      verifiedAt: profile.verifiedAt ?? null,
      note: profile.verificationNote ?? null,
    },
    workload: {
      pending: counts.awaiting_ca_review || 0,
      inProgress: counts.under_ca_review || 0,
      awaitingClientInformation: counts.changes_requested || 0,
      invalidated: counts.approval_invalidated || 0,
      completed: (counts.approved || 0) + (counts.completed || 0),
    },
    statusBreakdown: counts,
    upcomingDeadlines: upcomingDeadlines(),
    recentlyReviewed: recentReviews,
    recentActivity,
    generatedAt: new Date(),
  };
}

/** Assigned businesses with real workload and compliance signals. */
export async function listCaClients(caUserId, input = {}) {
  const { search, compliance, limit, offset } = caClientQuerySchema.parse(input);
  const db = await getDb();
  const assignments = await activeAssignments(caUserId);
  const businessIds = assignments.map(row => Number(row.businessId));
  if (businessIds.length === 0) {
    return { items: [], total: 0, limit, offset, counts: { all: 0, needs_attention: 0, on_track: 0, no_activity: 0 } };
  }

  let clients = [];

  if (!db) {
    const operations = await import("./operations.js");
    clients = businessIds.map(businessId => {
      const biz = inMemoryBusinesses.find(row => Number(row.id) === businessId) ?? null;
      if (!biz) return null;
      const tasks = operations.inMemoryTasks.filter(task => Number(task.businessId) === businessId);
      const openTasks = tasks.filter(task => OPEN_TASK_STATUSES.includes(task.status)).length;
      const openRequirements = tasks.reduce((sum, task) => (
        sum + (task.requirements ?? []).filter(req => ["missing", "needs_review"].includes(req.status)).length
      ), 0);
      const needsAttentionTasks = tasks.filter(task => ["needs_review", "blocked", "rejected"].includes(task.status)).length;
      const assignment = memoryAssignments(caUserId).find(row => Number(row.businessId) === businessId);
      return {
        id: biz.id,
        name: biz.name,
        legalName: biz.legalName ?? null,
        industry: biz.industry,
        businessType: biz.businessType,
        gstin: biz.gstin ?? null,
        pan: biz.pan ?? null,
        status: biz.status ?? "active",
        email: biz.email ?? null,
        phone: biz.phone ?? null,
        assignedAt: assignment?.assignedAt ?? null,
        totalTasks: tasks.length,
        openTasks,
        openRequirements,
        compliance: complianceState({ openRequirements, needsAttentionTasks, totalTasks: tasks.length }),
      };
    }).filter(Boolean);
  } else {
    const rows = await db
      .select({
        business: businesses,
        assignedAt: caAssignments.assignedAt,
      })
      .from(caAssignments)
      .innerJoin(businesses, eq(caAssignments.businessId, businesses.id))
      .where(and(eq(caAssignments.caUserId, caUserId), eq(caAssignments.status, "active")));

    const taskRows = await db
      .select({ businessId: operationalTasks.businessId, status: operationalTasks.status })
      .from(operationalTasks)
      .where(inArray(operationalTasks.businessId, businessIds));

    const requirementRows = await db
      .select({ businessId: operationalTasks.businessId, count: sql`count(*)` })
      .from(taskRequirements)
      .innerJoin(operationalTasks, eq(taskRequirements.taskId, operationalTasks.id))
      .where(and(
        inArray(operationalTasks.businessId, businessIds),
        inArray(taskRequirements.status, ["missing", "needs_review"]),
      ))
      .groupBy(operationalTasks.businessId);
    const requirementMap = new Map(requirementRows.map(row => [Number(row.businessId), Number(row.count)]));

    clients = rows.map(({ business, assignedAt }) => {
      const tasks = taskRows.filter(task => Number(task.businessId) === Number(business.id));
      const openTasks = tasks.filter(task => OPEN_TASK_STATUSES.includes(task.status)).length;
      const needsAttentionTasks = tasks.filter(task => ["needs_review", "blocked", "rejected"].includes(task.status)).length;
      const openRequirements = requirementMap.get(Number(business.id)) ?? 0;
      return {
        id: business.id,
        name: business.name,
        legalName: business.legalName ?? null,
        industry: business.industry,
        businessType: business.businessType,
        gstin: business.gstin ?? null,
        pan: business.pan ?? null,
        status: business.status ?? "active",
        email: business.email ?? null,
        phone: business.phone ?? null,
        assignedAt,
        totalTasks: tasks.length,
        openTasks,
        openRequirements,
        compliance: complianceState({ openRequirements, needsAttentionTasks, totalTasks: tasks.length }),
      };
    });
  }

  const counts = {
    all: clients.length,
    needs_attention: clients.filter(client => client.compliance === "needs_attention").length,
    on_track: clients.filter(client => client.compliance === "on_track").length,
    no_activity: clients.filter(client => client.compliance === "no_activity").length,
  };

  let filtered = clients;
  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(client =>
      client.name.toLowerCase().includes(q)
      || (client.legalName ?? "").toLowerCase().includes(q)
      || (client.gstin ?? "").toLowerCase().includes(q)
      || (client.pan ?? "").toLowerCase().includes(q));
  }
  if (compliance !== "all") {
    filtered = filtered.filter(client => client.compliance === compliance);
  }
  // A deactivated or suspended workspace is no longer an active client.
  filtered = filtered.filter(client => client.status === "active");
  filtered.sort((a, b) => a.name.localeCompare(b.name));

  const total = filtered.length;
  return { items: filtered.slice(offset, offset + limit), total, limit, offset, counts };
}

/**
 * Full client workspace for an assigned professional. Assignment is verified
 * before any business row, document or review record is read.
 */
export async function getCaClientWorkspace(caUserId, businessId) {
  const { profile, db } = await assertAssigned(caUserId, businessId);

  let business;
  let tasks = [];
  let requirements = [];
  let documentRows = [];
  let extractionRows = [];
  let preparations = [];
  let observations = [];
  let reviewRows = [];
  let timeline = [];

  if (!db) {
    const operations = await import("./operations.js");
    const biz = inMemoryBusinesses.find(row => Number(row.id) === Number(businessId));
    if (!biz) throw new HttpError(404, "The business workspace was not found.");
    business = {
      id: biz.id,
      name: biz.name,
      legalName: biz.legalName ?? null,
      businessType: biz.businessType,
      industry: biz.industry,
      email: biz.email ?? null,
      phone: biz.phone ?? null,
      addressLine1: biz.addressLine1 ?? null,
      city: biz.city ?? null,
      state: biz.state ?? null,
      postalCode: biz.postalCode ?? null,
      country: biz.country,
      currency: biz.currency,
      gstStatus: biz.gstStatus,
      gstin: biz.gstin ?? null,
      pan: biz.pan ?? null,
      status: biz.status ?? "active",
      financialYear: biz.financialYear,
      taxSystem: biz.taxSystem,
    };
    tasks = operations.inMemoryTasks.filter(task => Number(task.businessId) === Number(businessId));
    requirements = tasks.flatMap(task => (task.requirements ?? []).map(req => ({ ...req, taskTitle: task.title })));
    documentRows = operations.inMemoryDocuments
      .filter(entry => Number(entry.document?.businessId) === Number(businessId))
      .map(entry => entry.document);
    extractionRows = operations.inMemoryExtractions;
    preparations = operations.inMemoryGstPreparations.filter(prep => Number(prep.businessId) === Number(businessId));
    observations = inMemoryCaObservations.filter(row => Number(row.businessId) === Number(businessId));
    reviewRows = operations.inMemoryReviewRequests.filter(row => Number(row.businessId) === Number(businessId));
    timeline = inMemoryAdminAuditEvents
      .filter(entry => entry.event.entityType === "business" && String(entry.event.entityId) === String(businessId))
      .slice(0, 15);
  } else {
    const [bizRow] = await db
      .select({
        id: businesses.id,
        name: businesses.name,
        legalName: businesses.legalName,
        businessType: businesses.businessType,
        industry: businesses.industry,
        email: businesses.email,
        phone: businesses.phone,
        addressLine1: businesses.addressLine1,
        city: businesses.city,
        state: businesses.state,
        postalCode: businesses.postalCode,
        country: businesses.country,
        currency: businesses.currency,
        gstStatus: businesses.gstStatus,
        gstin: businesses.gstin,
        pan: businesses.pan,
        status: businesses.status,
        financialYear: businesses.financialYear,
        taxSystem: businesses.taxSystem,
      })
      .from(businesses)
      .where(eq(businesses.id, businessId))
      .limit(1);
    if (!bizRow) throw new HttpError(404, "The business workspace was not found.");
    business = bizRow;

    tasks = await db
      .select()
      .from(operationalTasks)
      .where(eq(operationalTasks.businessId, businessId))
      .orderBy(desc(operationalTasks.updatedAt));
    const taskIds = tasks.map(task => task.id);

    if (taskIds.length > 0) {
      requirements = await db
        .select()
        .from(taskRequirements)
        .where(inArray(taskRequirements.taskId, taskIds));
    }

    documentRows = await db
      .select({
        id: documents.id,
        originalName: documents.originalName,
        mimeType: documents.mimeType,
        sizeBytes: documents.sizeBytes,
        documentType: documents.documentType,
        status: documents.status,
        taskId: documents.taskId,
        storageUrl: documents.storageUrl,
        createdAt: documents.createdAt,
      })
      .from(documents)
      .where(eq(documents.businessId, businessId))
      .orderBy(desc(documents.createdAt))
      .limit(100);

    const documentIds = documentRows.map(doc => doc.id);
    if (documentIds.length > 0) {
      extractionRows = await db
        .select()
        .from(documentExtractions)
        .where(inArray(documentExtractions.documentId, documentIds));
    }

    preparations = await db
      .select()
      .from(gstPreparations)
      .where(eq(gstPreparations.businessId, businessId))
      .orderBy(desc(gstPreparations.updatedAt));

    observations = await db
      .select({
        id: caAuditObservations.id,
        taskId: caAuditObservations.taskId,
        decision: caAuditObservations.decision,
        observationTitle: caAuditObservations.observationTitle,
        detailedNotes: caAuditObservations.detailedNotes,
        certificateReference: caAuditObservations.certificateReference,
        invalidatedAt: caAuditObservations.invalidatedAt,
        invalidationReason: caAuditObservations.invalidationReason,
        createdAt: caAuditObservations.createdAt,
        caUserId: caAuditObservations.caUserId,
        reviewerName: caProfiles.fullName,
        membershipNumber: caProfiles.membershipNumber,
      })
      .from(caAuditObservations)
      .leftJoin(caProfiles, eq(caAuditObservations.caUserId, caProfiles.userId))
      .where(eq(caAuditObservations.businessId, businessId))
      .orderBy(desc(caAuditObservations.createdAt));

    reviewRows = await db
      .select()
      .from(reviewRequests)
      .where(eq(reviewRequests.businessId, businessId))
      .orderBy(desc(reviewRequests.createdAt))
      .limit(20);

    const auditRows = await db
      .select({
        id: auditEvents.id,
        action: auditEvents.action,
        entityType: auditEvents.entityType,
        entityId: auditEvents.entityId,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
        actorName: users.name,
      })
      .from(auditEvents)
      .leftJoin(users, eq(auditEvents.actorUserId, users.id))
      .where(eq(auditEvents.businessId, businessId))
      .orderBy(desc(auditEvents.createdAt))
      .limit(20);
    timeline = auditRows.map(row => ({ event: row, actorName: row.actorName }));
  }

  if ((business.status ?? "active") !== "active") {
    throw new HttpError(403, "This business workspace is not active. Client records are read-only while it is suspended or deactivated.");
  }

  const extractionMap = new Map();
  for (const row of extractionRows) {
    if (!extractionMap.has(Number(row.documentId))) extractionMap.set(Number(row.documentId), row);
  }

  const taskTitleMap = new Map(tasks.map(task => [Number(task.id), task.title]));
  const pendingRequirements = requirements
    .filter(req => ["missing", "needs_review"].includes(req.status))
    .map(req => ({
      id: req.id,
      taskId: req.taskId,
      taskTitle: req.taskTitle ?? taskTitleMap.get(Number(req.taskId)) ?? null,
      requirementKey: req.requirementKey,
      label: req.label,
      status: req.status,
      documentType: req.documentType,
      note: req.note ?? null,
    }));

  const periods = Array.from(new Set(
    tasks
      .filter(task => task.periodStart && task.periodEnd)
      .map(task => `${new Date(task.periodStart).toISOString().slice(0, 10)} → ${new Date(task.periodEnd).toISOString().slice(0, 10)}`),
  ));

  const gstTasks = tasks.filter(task => String(task.type).startsWith("gst_"));
  const directTaxTasks = tasks.filter(task =>
    ["income_tax_preparation", "tax_estimation", "payroll_assistance", "compliance_check"].includes(task.type));

  return {
    business,
    reviewer: {
      userId: profile.userId,
      membershipNumber: profile.membershipNumber,
      assignedAt: (await activeAssignments(caUserId)).find(row => Number(row.businessId) === Number(businessId))?.assignedAt ?? null,
    },
    financialPeriods: periods,
    summary: {
      totalTasks: tasks.length,
      openTasks: tasks.filter(task => OPEN_TASK_STATUSES.includes(task.status)).length,
      pendingRequirements: pendingRequirements.length,
      documents: documentRows.length,
      documentsPendingReview: documentRows.filter(doc => doc.status === "needs_review").length,
      gstPreparations: preparations.length,
      reviews: observations.length,
      invalidatedApprovals: observations.filter(obs => obs.invalidatedAt).length,
    },
    tasks: tasks.map(task => ({
      id: task.id,
      title: task.title,
      type: task.type,
      status: task.status,
      periodStart: task.periodStart,
      periodEnd: task.periodEnd,
      requiresProfessionalReview: Boolean(task.requiresProfessionalReview),
      version: Number(task.version ?? 0),
      requirementsMissing: requirements.filter(
        req => Number(req.taskId) === Number(task.id) && ["missing", "needs_review"].includes(req.status),
      ).length,
      updatedAt: task.updatedAt,
    })),
    documents: documentRows.map(doc => {
      const extraction = extractionMap.get(Number(doc.id));
      return {
        id: doc.id,
        originalName: doc.originalName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        documentType: doc.documentType,
        status: doc.status,
        taskId: doc.taskId,
        storageUrl: doc.storageUrl ?? null,
        createdAt: doc.createdAt,
        extraction: extraction
          ? {
              status: extraction.status,
              confidenceBps: extraction.confidenceBps ?? null,
              vendorName: extraction.vendorName ?? null,
              gstin: extraction.gstin ?? null,
              invoiceNumber: extraction.invoiceNumber ?? null,
              invoiceDate: extraction.invoiceDate ?? null,
              taxableValueMinor: extraction.taxableValueMinor ?? null,
              cgstMinor: extraction.cgstMinor ?? null,
              sgstMinor: extraction.sgstMinor ?? null,
              igstMinor: extraction.igstMinor ?? null,
              totalMinor: extraction.totalMinor ?? null,
            }
          : null,
      };
    }),
    pendingRequirements,
    gst: {
      preparations: preparations.map(prep => ({
        id: prep.id,
        taskId: prep.taskId,
        periodStart: prep.periodStart,
        periodEnd: prep.periodEnd,
        status: prep.status,
        salesMinor: prep.salesMinor,
        taxableValueMinor: prep.taxableValueMinor,
        cgstMinor: prep.cgstMinor,
        sgstMinor: prep.sgstMinor,
        igstMinor: prep.igstMinor,
        inputTaxCreditMinor: prep.inputTaxCreditMinor,
        netTaxPositionMinor: prep.netTaxPositionMinor,
        documentsRequiringReview: prep.documentsRequiringReview,
        updatedAt: prep.updatedAt,
      })),
      tasks: gstTasks.map(task => ({
        id: task.id,
        title: task.title,
        type: task.type,
        status: task.status,
        periodStart: task.periodStart,
        periodEnd: task.periodEnd,
      })),
    },
    directTax: {
      tasks: directTaxTasks.map(task => ({
        id: task.id,
        title: task.title,
        type: task.type,
        status: task.status,
        periodStart: task.periodStart,
        periodEnd: task.periodEnd,
      })),
      note: "Income-tax and TDS figures are shown only where a preparation exists. Prava does not invent a computation for a task that has not been prepared.",
    },
    reviewHistory: observations.map(obs => ({
      id: obs.id,
      taskId: obs.taskId,
      taskTitle: taskTitleMap.get(Number(obs.taskId)) ?? null,
      decision: obs.decision,
      observationTitle: obs.observationTitle,
      detailedNotes: obs.detailedNotes,
      certificateReference: obs.certificateReference,
      reviewerName: obs.reviewerName ?? null,
      membershipNumber: obs.membershipNumber ?? null,
      caUserId: obs.caUserId,
      invalidatedAt: obs.invalidatedAt ?? null,
      invalidationReason: obs.invalidationReason ?? null,
      createdAt: obs.createdAt,
    })),
    activity: [
      ...timeline.map(entry => ({
        kind: "audit",
        action: entry.event.action,
        entityType: entry.event.entityType,
        entityId: entry.event.entityId,
        actorName: entry.actorName ?? null,
        createdAt: entry.event.createdAt,
      })),
      ...reviewRows.map(row => ({
        kind: "review_request",
        action: `REVIEW_REQUEST_${String(row.status).toUpperCase()}`,
        entityType: "review_request",
        entityId: String(row.id),
        actorName: null,
        createdAt: row.createdAt,
      })),
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 20),
    generatedAt: new Date(),
  };
}

/** Task list across assigned workspaces, with the approval state the CA acts on. */
export async function listCaTasks(caUserId, input = {}) {
  const { status, businessId, search, limit, offset } = caTaskQuerySchema.parse(input);
  const queue = await getCaApprovalQueue(caUserId, { limit: 200 });
  let items = queue.items ?? [];

  if (businessId) {
    const assignments = await activeAssignments(caUserId);
    if (!assignments.some(row => Number(row.businessId) === Number(businessId))) {
      throw new HttpError(403, "You are not assigned to this business workspace.");
    }
    items = items.filter(item => Number(item.businessId) === Number(businessId));
  }

  const counts = {};
  for (const [bucket, statuses] of Object.entries(STATUS_BUCKETS)) {
    counts[bucket] = items.filter(item => statuses.includes(item.approvalStatus)).length;
  }
  counts.all = items.length;

  if (status !== "all") {
    const bucket = STATUS_BUCKETS[status] ?? [];
    items = items.filter(item => bucket.includes(item.approvalStatus));
  }
  if (search) {
    const q = search.toLowerCase();
    items = items.filter(item =>
      item.title.toLowerCase().includes(q)
      || (item.businessName ?? "").toLowerCase().includes(q));
  }

  const total = items.length;
  return {
    items: items.slice(offset, offset + limit).map(item => ({
      ...item,
      dueDate: item.periodEnd ?? null,
    })),
    total,
    limit,
    offset,
    counts,
    hasMore: offset + limit < total,
    generatedAt: new Date(),
  };
}

/** Structured CA → business requests, persisted as workspace action items. */
export async function listCaClientRequests(caUserId, { businessId, state = "all" } = {}) {
  const assignments = await activeAssignments(caUserId);
  const businessIds = assignments.map(row => Number(row.businessId));
  if (businessIds.length === 0) return { items: [], counts: { open: 0, resolved: 0, dismissed: 0 } };
  if (businessId && !businessIds.includes(Number(businessId))) {
    throw new HttpError(403, "You are not assigned to this business workspace.");
  }
  const scoped = businessId ? [Number(businessId)] : businessIds;
  const db = await getDb();
  let rows = [];

  if (!db) {
    const { inMemoryActionItems } = await import("./operations.js");
    rows = inMemoryActionItems
      .filter(item => scoped.includes(Number(item.businessId)))
      .map(item => ({
        id: item.id,
        businessId: item.businessId,
        businessName: inMemoryBusinesses.find(biz => Number(biz.id) === Number(item.businessId))?.name ?? null,
        taskId: item.taskId ?? null,
        type: item.type,
        title: item.title,
        description: item.description,
        status: item.status,
        priority: item.priority,
        createdAt: item.createdAt,
        resolvedAt: item.resolvedAt ?? null,
      }));
  } else {
    rows = await db
      .select({
        id: actionItems.id,
        businessId: actionItems.businessId,
        businessName: businesses.name,
        taskId: actionItems.taskId,
        type: actionItems.type,
        title: actionItems.title,
        description: actionItems.description,
        status: actionItems.status,
        priority: actionItems.priority,
        createdAt: actionItems.createdAt,
        resolvedAt: actionItems.resolvedAt,
      })
      .from(actionItems)
      .innerJoin(businesses, eq(actionItems.businessId, businesses.id))
      .where(inArray(actionItems.businessId, scoped))
      .orderBy(desc(actionItems.createdAt))
      .limit(200);
  }

  const counts = {
    open: rows.filter(row => row.status === "open").length,
    resolved: rows.filter(row => row.status === "resolved").length,
    dismissed: rows.filter(row => row.status === "dismissed").length,
  };
  const items = state === "all" ? rows : rows.filter(row => row.status === state);
  return { items, counts };
}

export async function createCaClientRequest(caUserId, input) {
  const parsed = caClientRequestSchema.parse(input);
  const { db } = await assertAssigned(caUserId, parsed.businessId);

  if (parsed.taskId) {
    const task = db
      ? (await db.select({ id: operationalTasks.id, businessId: operationalTasks.businessId })
          .from(operationalTasks).where(eq(operationalTasks.id, parsed.taskId)).limit(1))[0]
      : (await import("./operations.js")).inMemoryTasks.find(row => Number(row.id) === Number(parsed.taskId));
    if (!task) throw new HttpError(404, "The task referenced by this request was not found.");
    if (Number(task.businessId) !== Number(parsed.businessId)) {
      throw new HttpError(403, "The task does not belong to the selected business workspace.");
    }
  }

  let requestId;
  if (!db) {
    const { inMemoryActionItems, saveStateToDisk } = await import("./operations.js");
    requestId = inMemoryActionItems.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
    inMemoryActionItems.unshift({
      id: requestId,
      businessId: parsed.businessId,
      taskId: parsed.taskId ?? null,
      type: parsed.type,
      title: parsed.title,
      description: parsed.description,
      status: "open",
      priority: parsed.priority,
      createdAt: new Date(),
    });
    saveStateToDisk();
  } else {
    const inserted = await db.insert(actionItems).values({
      businessId: parsed.businessId,
      taskId: parsed.taskId ?? null,
      type: parsed.type,
      title: parsed.title,
      description: parsed.description,
      status: "open",
      priority: parsed.priority,
    }).$returningId();
    requestId = inserted[0]?.id;
  }

  await recordCaAudit(caUserId, "CA_CLIENT_REQUEST_CREATED", "action_item", requestId, {
    businessId: parsed.businessId,
    taskId: parsed.taskId ?? null,
    priority: parsed.priority,
    type: parsed.type,
  });

  return {
    id: requestId,
    businessId: parsed.businessId,
    title: parsed.title,
    status: "open",
    priority: parsed.priority,
  };
}

async function recordCaAudit(actorUserId, action, entityType, entityId, metadata) {
  const db = await getDb();
  if (db) {
    await db.insert(adminAuditEvents).values({
      actorUserId,
      action,
      entityType,
      entityId: entityId === null || entityId === undefined ? null : String(entityId),
      metadata: metadata ? JSON.stringify(metadata) : null,
    });
    return;
  }
  const profile = memoryProfile(actorUserId);
  inMemoryAdminAuditEvents.unshift({
    event: {
      id: inMemoryAdminAuditEvents.length + 1,
      actorUserId,
      action,
      entityType,
      entityId: entityId === null || entityId === undefined ? null : String(entityId),
      metadata: metadata ? JSON.stringify(metadata) : null,
      createdAt: new Date(),
    },
    actorName: profile?.fullName ?? "Chartered Accountant",
    actorEmail: profile?.email ?? null,
  });
}

/**
 * A CA may maintain their own contact and practice description. Membership
 * number, status and verification remain administrator-controlled.
 */
export async function updateOwnCaProfile(caUserId, input) {
  const parsed = caProfileUpdateSchema.parse(input);
  const db = await getDb();
  const profile = await getCaProfileForUser(caUserId);
  if (!profile) throw new HttpError(403, "A Chartered Accountant profile is required for this action.");

  if (!db) {
    const target = memoryProfile(caUserId);
    Object.assign(target, parsed, { updatedAt: new Date() });
    await recordCaAudit(caUserId, "CA_PROFILE_SELF_UPDATED", "ca_profile", caUserId, { fields: Object.keys(parsed) });
    return { success: true };
  }

  await db.update(caProfiles).set({ ...parsed, updatedAt: new Date() }).where(eq(caProfiles.userId, caUserId));
  if (parsed.phone !== undefined) {
    await db.update(users).set({ phone: parsed.phone, updatedAt: new Date() }).where(eq(users.id, caUserId));
  }
  await recordCaAudit(caUserId, "CA_PROFILE_SELF_UPDATED", "ca_profile", caUserId, { fields: Object.keys(parsed) });
  return { success: true };
}
