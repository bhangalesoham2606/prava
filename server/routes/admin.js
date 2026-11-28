import { Router } from "express";
import { z } from "zod";
import { requireAdmin, sendData, sendError } from "../_core/middleware.js";
import {
  auditLogSchema,
  createBusinessInvitation,
  getAdminSecurityOverview,
  invitationSchema,
  revokeBusinessInvitation,
  rotateAdministratorPassword,
  rotatePasswordSchema,
  searchAdminAuditLog,
} from "../adminSecurity.js";
import {
  assignCaToBusiness,
  caAssignmentSchema,
  grantCaAccess,
  grantCaAccessSchema,
  listAllCas,
  resetCaPassword,
  resetCaPasswordSchema,
  unassignCaFromBusiness,
  updateCaStatus,
  updateCaStatusSchema,
} from "../caManagement.js";
import {
  getAdminBillingOverview,
  planUpdateSchema,
  subscriptionAdminSchema,
  updatePlanFromAdmin,
  updateSubscriptionFromAdmin,
} from "../entitlements.js";
import {
  auditGstSubmissionExport,
  csvForGstSubmissions,
  gstAdminDecisionSchema,
  gstAdminSearchSchema,
  listAdminGstSubmissions,
  rejectAuthorizedGstSubmission,
} from "../gstAdmin.js";
import {
  getIntegrationReadiness,
  integrationSettingsSchema,
  listIntegrationSettings,
  saveIntegrationSettings,
} from "../integrationReadiness.js";

const router = Router();

router.use(requireAdmin);

// Billing
router.get("/billing-overview", async (_req, res) => {
  try {
    const overview = await getAdminBillingOverview();
    return sendData(res, overview);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/update-plan", async (req, res) => {
  try {
    const parsed = planUpdateSchema.parse(req.body);
    const result = await updatePlanFromAdmin(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/update-subscription", async (req, res) => {
  try {
    const parsed = subscriptionAdminSchema.parse(req.body);
    const result = await updateSubscriptionFromAdmin(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Security & Audit
router.get("/security-overview", async (_req, res) => {
  try {
    const overview = await getAdminSecurityOverview();
    return sendData(res, overview);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/create-invitation", async (req, res) => {
  try {
    const parsed = invitationSchema.parse(req.body);
    const result = await createBusinessInvitation(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/revoke-invitation", async (req, res) => {
  try {
    const schema = z.object({ invitationId: z.number().int().positive() });
    const parsed = schema.parse(req.body);
    const result = await revokeBusinessInvitation(req.user.id, parsed.invitationId);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/rotate-password", async (req, res) => {
  try {
    const parsed = rotatePasswordSchema.parse(req.body);
    const result = await rotateAdministratorPassword(req.user, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

const auditLogHandler = async (req, res) => {
  try {
    const input = req.method === "POST" ? req.body : req.query;
    const parsed = auditLogSchema.parse(input);
    const result = await searchAdminAuditLog(parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/audit-log", auditLogHandler);
router.post("/audit-log", auditLogHandler);

// GST Submissions
const gstSubmissionsHandler = async (req, res) => {
  try {
    const input = req.method === "POST" ? req.body : req.query;
    const parsed = gstAdminSearchSchema.parse(input);
    const result = await listAdminGstSubmissions(parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/gst-submissions", gstSubmissionsHandler);
router.post("/gst-submissions", gstSubmissionsHandler);

const exportGstSubmissionsHandler = async (req, res) => {
  try {
    const input = req.method === "POST" ? req.body : req.query;
    const parsed = gstAdminSearchSchema.parse(input);
    const rows = await listAdminGstSubmissions(parsed);
    await auditGstSubmissionExport(req.user.id, parsed, rows.length);
    const filename = `prava-gst-submissions-${new Date().toISOString().slice(0, 10)}.csv`;
    const csv = csvForGstSubmissions(rows);
    return sendData(res, { filename, csv, generatedAt: new Date() });
  } catch (error) {
    return sendError(res, error);
  }
};
router.get("/export-gst-submissions", exportGstSubmissionsHandler);
router.post("/export-gst-submissions", exportGstSubmissionsHandler);

router.post("/reject-gst-submission", async (req, res) => {
  try {
    const parsed = gstAdminDecisionSchema.parse(req.body);
    const result = await rejectAuthorizedGstSubmission(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Integration Readiness & Settings
router.get("/integration-readiness", async (_req, res) => {
  try {
    const result = await getIntegrationReadiness();
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/integration-settings", async (_req, res) => {
  try {
    const result = await listIntegrationSettings();
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/update-integration-settings", async (req, res) => {
  try {
    const parsed = integrationSettingsSchema.parse(req.body);
    const result = await saveIntegrationSettings(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// CA Management (Admin)
router.get("/cas", async (_req, res) => {
  try {
    const result = await listAllCas();
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/cas/grant", async (req, res) => {
  try {
    const parsed = grantCaAccessSchema.parse(req.body);
    const result = await grantCaAccess(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/cas/status", async (req, res) => {
  try {
    const parsed = updateCaStatusSchema.parse(req.body);
    const result = await updateCaStatus(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/cas/reset-password", async (req, res) => {
  try {
    const parsed = resetCaPasswordSchema.parse(req.body);
    const result = await resetCaPassword(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/cas/assign", async (req, res) => {
  try {
    const parsed = caAssignmentSchema.parse(req.body);
    const result = await assignCaToBusiness(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/cas/unassign", async (req, res) => {
  try {
    const schema = z.object({
      caUserId: z.number().int().positive(),
      businessId: z.number().int().positive(),
    });
    const parsed = schema.parse(req.body);
    const result = await unassignCaFromBusiness(req.user.id, parsed.caUserId, parsed.businessId);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

// Platform Administration & Telemetry
router.get("/overview", async (_req, res) => {
  try {
    const { getPlatformOverview } = await import("../services/adminPlatformService.js");
    const overview = await getPlatformOverview();
    return sendData(res, overview);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/businesses", async (req, res) => {
  try {
    const { getAdminBusinessesList } = await import("../services/adminPlatformService.js");
    const list = await getAdminBusinessesList({
      search: req.query.search || "",
      status: req.query.status || "all",
      country: req.query.country || "all",
    });
    return sendData(res, list);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/businesses/:id", async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const { getAdminBusinessDetail } = await import("../services/adminPlatformService.js");
    const detail = await getAdminBusinessDetail(businessId);
    return sendData(res, detail);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.post("/businesses/:id/status", async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const bodySchema = z.object({
      status: z.enum(["active", "suspended"]),
      reason: z.string().trim().max(500).optional().default(""),
    });
    const parsed = bodySchema.parse(req.body ?? {});
    const { setBusinessAccountStatus } = await import("../services/adminPlatformService.js");
    const result = await setBusinessAccountStatus(
      req.user.id,
      businessId,
      parsed.status,
      parsed.reason
    );
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.get("/ocr/queue", async (req, res) => {
  try {
    const { getAdminOcrQueue } = await import("../services/adminPlatformService.js");
    const queue = await getAdminOcrQueue({
      status: req.query.status || "all",
      limit: Math.min(200, Math.max(1, Number(req.query.limit) || 50)),
    });
    return sendData(res, queue);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/ocr/retry/:id", async (req, res) => {
  try {
    const documentId = z.coerce.number().int().positive().parse(req.params.id);
    const { retryOcrExtraction } = await import("../services/adminPlatformService.js");
    const result = await retryOcrExtraction(req.user.id, documentId);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.get("/analytics", async (_req, res) => {
  try {
    const { getAdminAnalytics } = await import("../services/adminPlatformService.js");
    const analytics = await getAdminAnalytics();
    return sendData(res, analytics);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/users", async (req, res) => {
  try {
    const { getAdminUsersList } = await import("../services/adminPlatformService.js");
    const result = await getAdminUsersList({
      search: req.query.search || "",
      role: req.query.role || "all",
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/users/:id/status", async (req, res) => {
  try {
    const targetUserId = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = z.object({
      status: z.enum(["active", "deactivated", "suspended", "soft_deleted"]),
      reason: z.string().trim().max(500).optional().default(""),
    }).parse(req.body ?? {});
    const { setUserAccountStatus } = await import("../services/adminPlatformService.js");
    const result = await setUserAccountStatus(req.user.id, targetUserId, parsed.status, parsed.reason);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.post("/businesses/:id/update", async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      legalName: z.string().trim().max(200).optional(),
      gstin: z.string().trim().max(32).optional(),
      businessType: z.string().trim().max(96).optional(),
      industry: z.string().trim().max(120).optional(),
      email: z.string().trim().email().max(320).optional(),
      phone: z.string().trim().max(32).optional(),
      city: z.string().trim().max(96).optional(),
      state: z.string().trim().max(96).optional(),
    }).parse(req.body ?? {});
    const { updateAdminBusinessDetail } = await import("../services/adminPlatformService.js");
    const result = await updateAdminBusinessDetail(req.user.id, businessId, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

export default router;
