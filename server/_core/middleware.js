import { UNAUTHED_ERR_MSG, NOT_ADMIN_ERR_MSG, NOT_CA_ERR_MSG } from "../../shared/const.js";
import { HttpError } from "../../shared/_core/errors.js";
import { sdk } from "./sdk.js";

export async function authenticate(req, res, next) {
  req.authError = null;
  try {
    req.user = await sdk.authenticateRequest(req);
  } catch (error) {
    req.user = null;
    const isAuthFailure =
      error instanceof HttpError ||
      error?.name === "HttpError" ||
      error?.statusCode === 401 ||
      error?.statusCode === 403;
    if (!isAuthFailure) {
      // Preserve infrastructure/database failures so /api/auth/me and protected
      // endpoints return 503 instead of silently behaving as logged-out.
      req.authError = error;
    }
  }
  next();
}

export function requireUser(req, res, next) {
  if (req.authError) {
    return sendError(res, req.authError, 503);
  }
  if (!req.user) {
    return res.status(401).json({ error: { message: UNAUTHED_ERR_MSG } });
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ error: { message: NOT_ADMIN_ERR_MSG } });
  }
  next();
}

export function requireCa(req, res, next) {
  if (!req.user || (req.user.role !== "ca" && req.user.role !== "admin")) {
    return res.status(403).json({ error: { message: NOT_CA_ERR_MSG } });
  }
  next();
}

export function sendData(res, data, status = 200) {
  return res.status(status).json({ data });
}

const TRANSIENT_DB_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "PROTOCOL_CONNECTION_LOST",
  "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR",
  "PROTOCOL_ENQUEUE_AFTER_QUIT",
  "ER_CON_COUNT_ERROR",
  "ER_TOO_MANY_USER_CONNECTIONS",
  "ER_SERVER_SHUTDOWN",
]);

const KNOWN_SQL_ERROR_CODES = new Set([
  "ER_BAD_FIELD_ERROR",
  "ER_NO_SUCH_TABLE",
  "ER_PARSE_ERROR",
  "ER_DUP_ENTRY",
  "ER_NO_REFERENCED_ROW_2",
  "ER_LOCK_WAIT_TIMEOUT",
  "ER_LOCK_DEADLOCK",
]);

function classifyDatabaseError(error) {
  if (!error || typeof error !== "object") return null;

  const cause = error.cause && typeof error.cause === "object" ? error.cause : null;
  const code = cause?.code || error.code || null;
  const errno = cause?.errno ?? error.errno ?? null;
  const sqlState = cause?.sqlState ?? error.sqlState ?? null;
  const message = typeof error.message === "string" ? error.message : "";
  const isDrizzleQueryFailure = message.startsWith("Failed query:");

  const isTransientConnectionError =
    (code && TRANSIENT_DB_ERROR_CODES.has(code)) ||
    (typeof cause?.message === "string" &&
      /(ECONNRESET|ECONNREFUSED|ETIMEDOUT|Connection lost|Too many connections|closed state)/i.test(cause.message));

  const isSqlError =
    isDrizzleQueryFailure ||
    Boolean(sqlState) ||
    Boolean(errno) ||
    (code && KNOWN_SQL_ERROR_CODES.has(code));

  if (!isTransientConnectionError && !isSqlError) {
    return null;
  }

  return {
    code: code || "UNKNOWN_DB_ERROR",
    errno,
    sqlState,
    sqlMessage:
      typeof cause?.sqlMessage === "string"
        ? cause.sqlMessage
        : typeof cause?.message === "string" && !cause.message.startsWith("Failed query:")
        ? cause.message
        : undefined,
    isConnectionError: isTransientConnectionError || (isDrizzleQueryFailure && !code && !sqlState),
  };
}

export function sendError(res, error, fallbackStatus = 500) {
  const dbError = classifyDatabaseError(error);
  if (dbError) {
    console.error("[Database] Query failure:", {
      code: dbError.code,
      errno: dbError.errno ?? undefined,
      sqlState: dbError.sqlState ?? undefined,
      sqlMessage: dbError.sqlMessage,
    });
    const status = dbError.isConnectionError ? 503 : 500;
    const message = dbError.isConnectionError
      ? "Database service is temporarily unavailable. Please try again in a moment."
      : "A server database error occurred. Please try again or contact support if this persists.";
    return res.status(status).json({ error: { message } });
  }

  const status =
    error?.statusCode ||
    error?.status ||
    (error?.message === UNAUTHED_ERR_MSG
      ? 401
      : error?.message === NOT_ADMIN_ERR_MSG || error?.message === NOT_CA_ERR_MSG
      ? 403
      : fallbackStatus);
  const payload = { message: error?.message || "Internal server error" };
  // Machine-readable fields let the client show actionable guidance instead of
  // a generic failure (e.g. EMAIL_PORT_BLOCKED during OTP login).
  if (error?.code) payload.code = error.code;
  if (error?.hint) payload.hint = error.hint;
  if (error?.details !== undefined) payload.details = error.details;
  return res.status(status).json({ error: payload });
}
