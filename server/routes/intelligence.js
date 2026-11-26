import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../shared/_core/errors.js";
import { requireUser, sendData, sendError } from "../_core/middleware.js";
import { getBusinessForUser, getBusinessesForUser } from "../db.js";
import { listDocumentsForUser } from "../operations.js";
import { runBusinessIntelligence, getDashboardIntelligence } from "../intelligenceEngine.js";
import { analyzeTdsForBusiness, calculateTdsForPayment, getTdsDashboardSummary } from "../tdsEngine.js";
import { buildAccountsReceivable, buildAccountsPayable } from "../arApEngine.js";
import { calculateBusinessHealthScore } from "../healthScore.js";

const router = Router();

router.use(requireUser);

const tdsCalculateSchema = z.object({
  amount: z.coerce.number().finite().nonnegative().max(1e12),
  vendorName: z.string().trim().max(200).optional().default(""),
  vendorPan: z.string().trim().max(20).nullable().optional(),
  vendorType: z.string().trim().max(40).optional(),
  section: z.string().trim().max(20).nullable().optional(),
  description: z.string().trim().max(500).optional().default(""),
});

async function resolveAuthorizedBusinessId(req) {
  const raw = req.query.businessId ?? req.body?.businessId;
  if (raw !== undefined && raw !== null && raw !== "") {
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new HttpError(400, "A valid positive businessId is required.");
    }
    const member = await getBusinessForUser(parsed, req.user.id);
    if (!member) {
      throw new HttpError(403, "You do not have access to this workspace.");
    }
    return parsed;
  }
  const bizList = await getBusinessesForUser(req.user.id);
  return bizList?.[0]?.id;
}

// GET /api/intelligence/overview — lightweight for dashboard
router.get("/overview", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    if (!businessId) {
      return sendData(res, {
        healthScore: 75,
        healthGrade: "B",
        healthGradeLabel: "Good Standing",
        healthColor: "green",
        criticalCount: 0,
        warningCount: 0,
        topFindings: [],
        todayActions: [],
        gstEstimateMinor: 0,
        tdsEstimateMinor: 0,
        arOutstandingMinor: 0,
        arOverdueMinor: 0,
        apDueThisMonthMinor: 0,
        revenueMinor: 0,
        expensesMinor: 0,
      });
    }
    const overview = await getDashboardIntelligence(businessId);
    return sendData(res, overview);
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /api/intelligence/full — deep analysis
router.get("/full", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    if (!businessId) {
      return sendError(res, new HttpError(404, "Business not found"), 404);
    }
    const report = await runBusinessIntelligence(businessId);
    return sendData(res, report);
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /api/intelligence/tds — comprehensive TDS status
router.get("/tds", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    const docs = businessId ? await listDocumentsForUser(req.user.id, businessId) : [];
    const analysis = analyzeTdsForBusiness(docs);
    const summary = getTdsDashboardSummary(docs);
    return sendData(res, { analysis, summary });
  } catch (error) {
    return sendError(res, error);
  }
});

// POST /api/intelligence/tds/calculate — check a specific payment
router.post("/tds/calculate", async (req, res) => {
  try {
    const input = tdsCalculateSchema.parse(req.body ?? {});
    const result = calculateTdsForPayment(input);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

// GET /api/intelligence/ar — accounts receivable (money owed to you)
router.get("/ar", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    const docs = businessId ? await listDocumentsForUser(req.user.id, businessId) : [];
    const extractions = docs.filter(d => d.extraction);
    const ar = buildAccountsReceivable(extractions);
    return sendData(res, ar);
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /api/intelligence/ap — accounts payable (bills to pay)
router.get("/ap", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    const docs = businessId ? await listDocumentsForUser(req.user.id, businessId) : [];
    const extractions = docs.filter(d => d.extraction);
    const ap = buildAccountsPayable(extractions);
    return sendData(res, ap);
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /api/intelligence/health-score — verifiable 0-100 business health score
router.get("/health-score", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    if (!businessId) {
      return sendData(res, calculateBusinessHealthScore({}));
    }
    const docs = await listDocumentsForUser(req.user.id, businessId);
    const extractions = docs.filter(d => d.extraction);
    const tdsAnalysis = analyzeTdsForBusiness(docs);
    const tdsData = getTdsDashboardSummary(docs);
    const arData = buildAccountsReceivable(extractions);
    const apData = buildAccountsPayable(extractions, tdsAnalysis.vendors || []);
    const health = calculateBusinessHealthScore({ documents: docs, arData, apData, tdsData });
    return sendData(res, health);
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /api/intelligence/today-actions — "What should I do today?"
router.get("/today-actions", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req);
    if (!businessId) {
      return sendData(res, { actions: [], count: 0, criticalCount: 0, warningCount: 0 });
    }
    const report = await runBusinessIntelligence(businessId);
    return sendData(res, {
      actions: report.todayActions,
      count: report.todayActions.length,
      criticalCount: report.criticalCount,
      warningCount: report.warningCount,
    });
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
