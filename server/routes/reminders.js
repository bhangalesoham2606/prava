import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../shared/_core/errors.js";
import { requireUser, sendData, sendError } from "../_core/middleware.js";
import {
  dismissReminder,
  dispatchPendingReminders,
  getReminderPreferences,
  getRemindersForBusiness,
  markReminderRead,
  scanAndScheduleReminders,
  updateReminderPreferences,
} from "../services/reminderService.js";
import { getBusinessForUser, getBusinessesForUser } from "../db.js";

export const remindersRouter = Router();

remindersRouter.use(requireUser);

const preferencesUpdateSchema = z.object({
  businessId: z.coerce.number().int().positive().optional(),
  emailEnabled: z.boolean().optional(),
  inAppEnabled: z.boolean().optional(),
  advanceDays: z.number().int().min(1).max(30).optional(),
  cooldownHours: z.number().int().min(1).max(168).optional(),
});

async function resolveAuthorizedBusinessId(req, rawBizId) {
  if (rawBizId !== undefined && rawBizId !== null && rawBizId !== "") {
    const parsed = Number(rawBizId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new HttpError(400, "A valid positive businessId is required.");
    }
    const member = await getBusinessForUser(parsed, req.user.id);
    if (!member) {
      throw new HttpError(403, "You do not have access to this workspace.");
    }
    return parsed;
  }
  const userBusinesses = await getBusinessesForUser(req.user.id);
  if (!userBusinesses?.length) {
    throw new HttpError(404, "No workspace found for this account.");
  }
  return userBusinesses[0].id;
}

remindersRouter.get("/", async (req, res) => {
  try {
    const activeBizId = await resolveAuthorizedBusinessId(req, req.query.businessId);

    // Scan and sync latest obligations
    await scanAndScheduleReminders(activeBizId, req.user.email);

    const data = getRemindersForBusiness(activeBizId, {
      unreadOnly: req.query.unread === "true",
    });
    return sendData(res, data);
  } catch (error) {
    return sendError(res, error);
  }
});

remindersRouter.post("/:id/read", async (req, res) => {
  try {
    const userBusinesses = await getBusinessesForUser(req.user.id);
    let success = false;
    for (const biz of userBusinesses) {
      if (markReminderRead(req.params.id, biz.id)) {
        success = true;
        break;
      }
    }
    if (!success) {
      return sendError(res, new HttpError(404, "Reminder not found for your workspaces."), 404);
    }
    return sendData(res, { success });
  } catch (error) {
    return sendError(res, error);
  }
});

remindersRouter.post("/:id/dismiss", async (req, res) => {
  try {
    const userBusinesses = await getBusinessesForUser(req.user.id);
    let success = false;
    for (const biz of userBusinesses) {
      if (dismissReminder(req.params.id, biz.id)) {
        success = true;
        break;
      }
    }
    if (!success) {
      return sendError(res, new HttpError(404, "Reminder not found for your workspaces."), 404);
    }
    return sendData(res, { success });
  } catch (error) {
    return sendError(res, error);
  }
});

remindersRouter.get("/preferences", async (req, res) => {
  try {
    const businessId = await resolveAuthorizedBusinessId(req, req.query.businessId);
    const prefs = getReminderPreferences(businessId);
    return sendData(res, prefs);
  } catch (error) {
    return sendError(res, error);
  }
});

remindersRouter.put("/preferences", async (req, res) => {
  try {
    const parsed = preferencesUpdateSchema.parse(req.body ?? {});
    const businessId = await resolveAuthorizedBusinessId(req, parsed.businessId);
    const { businessId: _ignored, ...updates } = parsed;
    const updated = updateReminderPreferences(businessId, updates);
    return sendData(res, updated);
  } catch (error) {
    return sendError(res, error, 400);
  }
});

remindersRouter.post("/trigger-check", async (req, res) => {
  try {
    const allowedBusinessIds = req.user.role === "admin"
      ? null
      : (await getBusinessesForUser(req.user.id)).map(b => b.id);
    const result = await dispatchPendingReminders({ businessIds: allowedBusinessIds });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error);
  }
});

export default remindersRouter;
