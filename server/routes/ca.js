import { Router } from "express";
import { requireCa, sendData, sendError } from "../_core/middleware.js";
import {
  caDecisionSchema,
  getAssignedWorkspacesForCa,
  getCaApprovalQueue,
  getCaDashboardStats,
  getCaProfileForUser,
  getTaskForCa,
  listCaReviewQueue,
  submitCaDecision,
} from "../caManagement.js";
import {
  caClientQuerySchema,
  caClientRequestSchema,
  caProfileUpdateSchema,
  caTaskQuerySchema,
  createCaClientRequest,
  getCaClientWorkspace,
  getCaDashboard,
  listCaClientRequests,
  listCaClients,
  listCaTasks,
  updateOwnCaProfile,
} from "../caPortal.js";

const router = Router();

// Professional portal APIs are for Chartered Accountants only. Administrator
// access to platform data happens through /api/admin, never by impersonating a
// professional decision-maker here.
router.use((req, res, next) => {
  if (req.user?.role !== "ca") {
    return res.status(403).json({
      error: { message: "Chartered Accountant access is required for the professional portal." },
    });
  }
  return next();
});

router.use(requireCa);

// A suspended or revoked professional cannot use any CA endpoint, even with a
// session that was issued before the status changed.
router.use(async (req, res, next) => {
  if (req.user.role !== "ca") return next();
  try {
    const profile = await getCaProfileForUser(req.user.id);
    if (!profile) {
      return res.status(403).json({
        error: { message: "No Chartered Accountant profile is recorded for this account." },
      });
    }
    if (profile.status !== "active") {
      return res.status(403).json({
        error: { message: `Your professional access is ${profile.status}. Contact Prava operations.` },
      });
    }
    return next();
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/dashboard", async (req, res) => {
  try {
    const stats = await getCaDashboard(req.user.id);
    return sendData(res, stats);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/profile", async (req, res) => {
  try {
    const profile = await getCaProfileForUser(req.user.id);
    return sendData(res, profile);
  } catch (error) {
    return sendError(res, error);
  }
});

router.patch("/profile", async (req, res) => {
  try {
    const parsed = caProfileUpdateSchema.parse(req.body ?? {});
    const result = await updateOwnCaProfile(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.get("/workspaces", async (req, res) => {
  try {
    const workspaces = await getAssignedWorkspacesForCa(req.user.id);
    return sendData(res, workspaces);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/clients", async (req, res) => {
  try {
    const parsed = caClientQuerySchema.parse(req.query);
    const clients = await listCaClients(req.user.id, parsed);
    return sendData(res, clients);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/clients/:businessId", async (req, res) => {
  try {
    const businessId = Number(req.params.businessId);
    if (!Number.isInteger(businessId) || businessId <= 0) {
      return res.status(400).json({ error: { message: "A valid business id is required." } });
    }
    const workspace = await getCaClientWorkspace(req.user.id, businessId);
    return sendData(res, workspace);
  } catch (error) {
    return sendError(res, error, 403);
  }
});

router.get("/review-queue", async (req, res) => {
  try {
    const queue = await listCaReviewQueue(req.user.id);
    return sendData(res, queue);
  } catch (error) {
    return sendError(res, error);
  }
});

// Approval workload derived from the same persisted records the business sees.
router.get("/approval-queue", async (req, res) => {
  try {
    const queue = await getCaApprovalQueue(req.user.id, {
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return sendData(res, queue);
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/tasks", async (req, res) => {
  try {
    const parsed = caTaskQuerySchema.parse(req.query);
    const tasks = await listCaTasks(req.user.id, parsed);
    return sendData(res, tasks);
  } catch (error) {
    return sendError(res, error);
  }
});

// Full evidence view for an assigned professional only.
router.get("/tasks/:taskId", async (req, res) => {
  try {
    const taskId = Number(req.params.taskId);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: { message: "A valid task id is required." } });
    }
    const view = await getTaskForCa(req.user.id, taskId);
    return sendData(res, view);
  } catch (error) {
    return sendError(res, error, 403);
  }
});

router.get("/requests", async (req, res) => {
  try {
    const businessId = req.query.businessId ? Number(req.query.businessId) : undefined;
    if (req.query.businessId && (!Number.isInteger(businessId) || businessId <= 0)) {
      return res.status(400).json({ error: { message: "A valid business id is required." } });
    }
    const state = ["open", "resolved", "dismissed"].includes(req.query.state) ? req.query.state : "all";
    const requests = await listCaClientRequests(req.user.id, { businessId, state });
    return sendData(res, requests);
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/requests", async (req, res) => {
  try {
    const parsed = caClientRequestSchema.parse(req.body ?? {});
    const result = await createCaClientRequest(req.user.id, parsed);
    return sendData(res, result, 201);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

router.post("/submit-decision", async (req, res) => {
  try {
    const parsed = caDecisionSchema.parse(req.body);
    const result = await submitCaDecision(req.user.id, parsed);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
