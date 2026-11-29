import { Router } from "express";
import {
  loginStep1,
  loginStep2,
  resendLoginOtp,
  registerAccount,
  forgotPasswordRequest,
  forgotPasswordVerify,
  forgotPasswordReset,
  logout,
} from "../controllers/auth.controller.js";
import { signInLocalAdministrator, adminLoginSchema } from "../adminLogin.js";
import { signInCa, caLoginSchema } from "../caAuth.js";
import {
  authenticateWithGoogle,
  checkGoogleOAuthClient,
  getGoogleOAuthConfiguration,
} from "../services/googleAuth.service.js";
import { sendData, sendError } from "../_core/middleware.js";

export const authRouter = Router();

// Current User Session
authRouter.get("/me", (req, res) => {
  if (req.authError) {
    return sendError(res, req.authError, 503);
  }
  return sendData(res, req.user || null);
});

// Step 1: Login with Email/Mobile + Password -> Dispatches OTP
authRouter.post("/login", async (req, res) => {
  try {
    const result = await loginStep1({ req, res }, req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 401);
  }
});

// Step 2: Verify Login OTP -> Issues JWT Session Token & Cookie
authRouter.post("/verify-otp", async (req, res) => {
  try {
    const result = await loginStep2({ req, res }, req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

// Resend Login OTP
authRouter.post("/resend-otp", async (req, res) => {
  try {
    const result = await resendLoginOtp(req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

// Register New Business Account -> Dispatches Verification OTP
authRouter.post("/register", async (req, res) => {
  try {
    const result = await registerAccount({ req, res }, req.body);
    return sendData(res, result, 201);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

// Forgot Password Flow
authRouter.post("/forgot-password/request", async (req, res) => {
  try {
    const result = await forgotPasswordRequest(req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

authRouter.post("/forgot-password/verify", async (req, res) => {
  try {
    const result = await forgotPasswordVerify(req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

authRouter.post("/forgot-password/reset", async (req, res) => {
  try {
    const result = await forgotPasswordReset(req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 400);
  }
});

// Admin Dedicated Login
authRouter.post("/admin-login", async (req, res) => {
  try {
    const input = adminLoginSchema.parse(req.body);
    const result = await signInLocalAdministrator({ req, res }, input);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 401);
  }
});

// CA Portal Dedicated Login
authRouter.post("/ca-login", async (req, res) => {
  try {
    const input = caLoginSchema.parse(req.body);
    const result = await signInCa({ req, res }, input);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 401);
  }
});

// Google OAuth Endpoints
authRouter.get("/google/config", async (req, res) => {
  const config = getGoogleOAuthConfiguration();
  // Tell the client whether Google will actually accept this deployment, so
  // the login page can explain it instead of bouncing users to Google's
  // "Access blocked" page.
  const { state: clientState } =
    config.configured && config.redirectUri
      ? await checkGoogleOAuthClient(config)
      : { state: "unknown" };
  return sendData(res, {
    ...config,
    clientState,
    redirectUriRegistered: clientState === "registered" ? true : clientState === "unknown" ? null : false,
    clientNotFound: clientState === "client_not_found",
  });
});

authRouter.post("/google", async (req, res) => {
  try {
    const result = await authenticateWithGoogle({ req, res }, req.body);
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, error.statusCode || 401);
  }
});

authRouter.get("/google/callback", async (req, res) => {
  try {
    const code = req.query.code;
    if (!code) {
      return res.redirect("/login?error=" + encodeURIComponent("Missing Google authorization code."));
    }
    const result = await authenticateWithGoogle({ req, res }, { code: String(code) });
    return res.redirect(result.redirectTo || "/dashboard");
  } catch (error) {
    return res.redirect("/login?error=" + encodeURIComponent(error.message || "Google sign in failed."));
  }
});

// Logout: Revokes session token & clears cookie
authRouter.post("/logout", (req, res) => {
  try {
    const result = logout({ req, res });
    return sendData(res, result);
  } catch (error) {
    return sendError(res, error, 500);
  }
});

export default authRouter;
