import { Router } from "express";
import { COOKIE_NAME } from "../../shared/const.js";
import { requireUser, sendData, sendError } from "../_core/middleware.js";
import {
  changePassword,
  getSecurityProfile,
  logoutOtherSessions,
  requestAccountDeletion,
  updateProfile,
} from "../controllers/user.controller.js";

export const userRouter = Router();

userRouter.use(requireUser);

userRouter.get("/profile", async (req, res) => {
  try {
    const profile = await getSecurityProfile(req.user);
    return sendData(res, profile);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

const handleUpdateProfile = async (req, res) => {
  try {
    const updated = await updateProfile(req.user, req.body);
    return sendData(res, updated);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
};
userRouter.patch("/profile", handleUpdateProfile);
userRouter.post("/profile", handleUpdateProfile);

userRouter.post("/change-password", async (req, res) => {
  try {
    const result = await changePassword(req.user, req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

userRouter.post("/logout-other-sessions", async (req, res) => {
  try {
    const currentToken =
      req.cookies?.[COOKIE_NAME] ||
      (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null);
    const result = await logoutOtherSessions(req.user, currentToken);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

userRouter.post("/delete-request", async (req, res) => {
  try {
    const result = await requestAccountDeletion(req.user, req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

export default userRouter;
