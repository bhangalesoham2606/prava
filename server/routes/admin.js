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
  resetCaPassword,
  resetCaPasswordSchema,
  unassignCaFromBusiness,
  updateCaStatus,
  updateCaStatusSchema,
} from "../caManagement.js";
import {
  adminBusinessQuerySchema,
  adminBusinessStatusSchema,
  adminUserQuerySchema,
  adminUserStatusSchema,
  createAdminBusiness,
  createAdminBusinessSchema,
  createAdminUser,
  createAdminUserSchema,
  deactivateAdminBusiness,
  deleteAdminUser,
  getAdminBusinessDetail as getGovernanceBusinessDetail,
  getAdminDashboard,
  getAdminUserDetail,
  listAdminBusinesses,
  listAdminUsers,
  listCaDirectory,
  recordCaVerification,
  setAdminBusinessStatus,
  setAdminUserStatus,
  updateAdminBusiness,
  updateAdminBusinessSchema,
  updateAdminUser,
  updateAdminUserSchema,
  updateCaProfessionalDetails,
  updateCaProfessionalSchema,
  verifyCaSchema,
} from "../adminManagement.js";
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
    const result = await listCaDirectory();
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/cas/verify", async (req, res) => {
  try {
    const parsed = verifyCaSchema.parse(req.body ?? {});
    const result = await recordCaVerification(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.post("/cas/update", async (req, res) => {
  try {
    const parsed = updateCaProfessionalSchema.parse(req.body ?? {});
    const result = await updateCaProfessionalDetails(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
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

// Administration dashboard: every figure is a database aggregate.
router.get("/dashboard", async (_req, res) => {
  try {
    const dashboard = await getAdminDashboard();
    return sendData(res, dashboard);
  } catch (error) {
    return sendError(res, error);
  }
});

// User management
router.get("/users", async (req, res) => {
  try {
    const parsed = adminUserQuerySchema.parse(req.query);
    const result = await listAdminUsers(parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.post("/users", async (req, res) => {
  try {
    const parsed = createAdminUserSchema.parse(req.body ?? {});
    const result = await createAdminUser(req.user.id, parsed);
    return sendData(res, result, 201);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.get("/users/:id", async (req, res) => {
  try {
    const userId = z.coerce.number().int().positive().parse(req.params.id);
    const detail = await getAdminUserDetail(userId);
    return sendData(res, detail);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

const updateUserHandler = async (req, res) => {
  try {
    const userId = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = updateAdminUserSchema.parse(req.body ?? {});
    const result = await updateAdminUser(req.user.id, userId, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
};
router.patch("/users/:id", updateUserHandler);
router.post("/users/:id/update", updateUserHandler);

router.post("/users/:id/status", async (req, res) => {
  try {
    const userId = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = adminUserStatusSchema.parse(req.body ?? {});
    const result = await setAdminUserStatus(req.user.id, userId, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.delete("/users/:id", async (req, res) => {
  try {
    const userId = z.coerce.number().int().positive().parse(req.params.id);
    const result = await deleteAdminUser(req.user.id, userId);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

// Business management
router.get("/businesses", async (req, res) => {
  try {
    const parsed = adminBusinessQuerySchema.parse(req.query);
    const list = await listAdminBusinesses(parsed);
    return sendData(res, list);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.post("/businesses", async (req, res) => {
  try {
    const parsed = createAdminBusinessSchema.parse(req.body ?? {});
    const result = await createAdminBusiness(req.user.id, parsed);
    return sendData(res, result, 201);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.get("/businesses/:id", async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const detail = await getGovernanceBusinessDetail(businessId);
    return sendData(res, detail);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

const updateBusinessHandler = async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = updateAdminBusinessSchema.parse(req.body ?? {});
    const result = await updateAdminBusiness(req.user.id, businessId, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
};
router.patch("/businesses/:id", updateBusinessHandler);
router.post("/businesses/:id/update", updateBusinessHandler);

router.post("/businesses/:id/status", async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const parsed = adminBusinessStatusSchema.parse(req.body ?? {});
    const result = await setAdminBusinessStatus(req.user.id, businessId, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.delete("/businesses/:id", async (req, res) => {
  try {
    const businessId = z.coerce.number().int().positive().parse(req.params.id);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.slice(0, 500) : "";
    const result = await deactivateAdminBusiness(req.user.id, businessId, reason);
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

export default router;
