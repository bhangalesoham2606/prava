import { randomUUID } from "node:crypto";
import { mysqlDatabaseUrlError } from "./databaseConfig.js";

/**
 * Application security controls for the Prava API.
 *
 * These are deliberately dependency-free so they run identically in local
 * development, CI and production containers.
 */

const GOOGLE_ACCOUNTS = "https://accounts.google.com";
const GOOGLE_GSI = `${GOOGLE_ACCOUNTS}/gsi/`;
const GOOGLE_GSI_STYLE = `${GOOGLE_GSI}style`;
const GOOGLE_FONTS_CSS = "https://fonts.googleapis.com";
const GOOGLE_FONTS_FILES = "https://fonts.gstatic.com";
const PRODUCTION_CONNECT_SOURCES = [
  "'self'",
  GOOGLE_GSI,
  "https://open.er-api.com",
  "https://forge.butterfly-effect.dev",
].join(" ");

/**
 * Origin that serves signed source-document URLs (PDF/image previews).
 * Derived from the configured Supabase project so previews are allowed without
 * opening the policy to arbitrary origins.
 */
function documentStorageOrigin(isProduction) {
  const raw = (process.env.SUPABASE_URL || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && (isProduction || url.protocol !== "http:")) {
      throw new Error();
    }
    if (url.username || url.password) throw new Error();
    return url.origin;
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL without credentials and use HTTPS in production.");
  }
}

export function buildContentSecurityPolicy({ isProduction = true } = {}) {
  const scriptSrc = isProduction
    ? `'self' ${GOOGLE_ACCOUNTS}`
    : `'self' 'unsafe-inline' 'unsafe-eval' ${GOOGLE_ACCOUNTS}`;
  const storageOrigin = documentStorageOrigin(isProduction);
  const connectSrc = isProduction
    ? [PRODUCTION_CONNECT_SOURCES, storageOrigin].filter(Boolean).join(" ")
    : "'self' https: wss:";
  // PDFs and images are previewed in a same-origin iframe/blob or directly from
  // the signed storage URL. Without these entries the browser blocks the
  // document with ERR_BLOCKED_BY_CSP.
  const frameSrc = ["'self'", "blob:", GOOGLE_GSI, storageOrigin]
    .filter(Boolean)
    .join(" ");
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    `style-src 'self' 'unsafe-inline' ${GOOGLE_FONTS_CSS} ${GOOGLE_GSI_STYLE}`,
    `style-src-elem 'self' 'unsafe-inline' ${GOOGLE_FONTS_CSS} ${GOOGLE_GSI_STYLE}`,
    `font-src 'self' data: ${GOOGLE_FONTS_FILES}`,
    "img-src 'self' data: blob: https:",
    `connect-src ${connectSrc}`,
    `frame-src ${frameSrc}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

export function securityHeadersMiddleware({ isProduction = process.env.NODE_ENV === "production" } = {}) {
  const csp = buildContentSecurityPolicy({ isProduction });
  return function securityHeaders(req, res, next) {
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    // Google Identity Services renders its sign-in button in a popup/iframe and
    // relies on the window-opener relationship (postMessage). "same-origin"
    // severs that channel, so the Google flow bails out to
    // https://accounts.google.com/gsi/transform. Allow popups instead.
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()");
    next();
  };
}

function requestIdFor(res) {
  return (res && res.locals && res.locals.requestId) || randomUUID();
}

function rateLimitKey(req, prefix) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0])?.trim()
    || req.ip
    || req.socket?.remoteAddress
    || "unknown";
  return `${prefix}:${ip}`;
}

/**
 * Fixed-window in-process rate limiter. Sufficient for a single-instance
 * deployment; a multi-instance deployment must back this with shared storage
 * (see SECURITY.md).
 */
export function createRateLimiter({ windowMs = 60_000, max = 120, prefix = "rl", message } = {}) {
  const hits = new Map();

  const middleware = function rateLimiter(req, res, next) {
    const key = rateLimitKey(req, prefix);
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now - entry.startedAt >= windowMs) {
      entry = { count: 0, startedAt: now };
      hits.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(Math.ceil((entry.startedAt + windowMs - now) / 1000)));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.startedAt + windowMs - now) / 1000)));
      return res.status(429).json({
        error: { message: message || "Too many requests. Please slow down and try again shortly.", requestId: requestIdFor(res) },
      });
    }
    return next();
  };

  middleware.__store = hits;
  middleware.reset = () => hits.clear();
  middleware.cleanup = () => {
    const now = Date.now();
    for (const [key, entry] of hits) if (now - entry.startedAt >= windowMs) hits.delete(key);
  };
  return middleware;
}

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value));
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Defence-in-depth against cross-site request forgery for cookie-authenticated
 * JSON mutations. Requests without an Origin header (server-to-server, curl,
 * mobile) are allowed; browsers always send Origin for cross-site writes.
 */
export function createOriginGuard({ allowedOrigins = [], exemptPrefixes = [] } = {}) {
  const trusted = new Set(allowedOrigins.map(normalizeOrigin).filter(Boolean));
  return function originGuard(req, res, next) {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    if (exemptPrefixes.some(prefix => req.path.startsWith(prefix))) return next();
    const origin = req.headers.origin;
    if (!origin) return next();
    const normalized = normalizeOrigin(origin);
    const requestOrigin = normalizeOrigin(`${req.protocol}://${req.headers.host}`);
    if (normalized && (normalized === requestOrigin || trusted.has(normalized))) return next();
    return res.status(403).json({
      error: { message: "Request origin is not permitted for this operation.", requestId: requestIdFor(res) },
    });
  };
}

const MIN_SECRET_LENGTH = 32;

/**
 * Validates the production environment before the server accepts traffic.
 * Returns a structured result so callers can log every problem at once instead
 * of failing on the first missing value.
 */
export function validateProductionEnvironment(env = process.env) {
  const errors = [];
  if (env.NODE_ENV !== "production") return { ok: true, errors };

  if (!env.DATABASE_URL) {
    errors.push("DATABASE_URL is required: production must not use the ephemeral JSON fallback store.");
  } else {
    const databaseUrlError = mysqlDatabaseUrlError(env.DATABASE_URL);
    if (databaseUrlError) errors.push(databaseUrlError);
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < MIN_SECRET_LENGTH) {
    errors.push(`JWT_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters.`);
  }
  if (!env.APP_ORIGIN && !env.PUBLIC_APP_URL && !env.APP_URL) {
    errors.push("APP_ORIGIN (or APP_URL / PUBLIC_APP_URL) is required so cross-origin requests can be validated.");
  }
  if (env.ALLOW_EPHEMERAL_STORAGE === "true") {
    errors.push("ALLOW_EPHEMERAL_STORAGE must not be enabled in production.");
  }
  return { ok: errors.length === 0, errors };
}

export function assertProductionEnvironment(env = process.env, { logger = console } = {}) {
  const result = validateProductionEnvironment(env);
  if (!result.ok) {
    for (const message of result.errors) logger.error(`[config] ${message}`);
    const error = new Error(`Refusing to start with an incomplete production configuration: ${result.errors.join(" ")}`);
    error.code = "INVALID_PRODUCTION_CONFIG";
    throw error;
  }
  return result;
}

/** Ephemeral JSON persistence is allowed only for local development and tests. */
export function ephemeralPersistenceAllowed(env = process.env) {
  if (env.NODE_ENV === "production" && env.ALLOW_EPHEMERAL_STORAGE !== "true") return false;
  return true;
}

export function resolveTrustedOrigins(env = process.env) {
  return [env.APP_ORIGIN, env.PUBLIC_APP_URL, env.APP_URL]
    .filter(Boolean)
    .flatMap(value => String(value).split(","))
    .map(value => value.trim())
    .filter(Boolean);
}

/**
 * Shared in-memory login attempt tracker with bounded size and automatic
 * expiry cleanup, used across auth controllers to prevent brute-force attempts.
 */
export function createAttemptTracker({ maxAttempts = 5, windowMs = 15 * 60 * 1000, maxEntries = 5000 } = {}) {
  const attempts = new Map();

  function clientKey(req) {
    return req?.ip ?? req?.socket?.remoteAddress ?? "unknown";
  }

  function pruneExpired(now) {
    for (const [k, state] of attempts) {
      if (now - state.startedAt >= windowMs) {
        attempts.delete(k);
      }
    }
  }

  function canAttempt(req) {
    const key = clientKey(req);
    const state = attempts.get(key);
    if (!state) return true;
    if (Date.now() - state.startedAt >= windowMs) {
      attempts.delete(key);
      return true;
    }
    return state.count < maxAttempts;
  }

  function recordFailure(req) {
    const key = clientKey(req);
    const now = Date.now();
    if (attempts.size >= maxEntries) {
      pruneExpired(now);
      if (attempts.size >= maxEntries && !attempts.has(key)) {
        const oldestKey = attempts.keys().next().value;
        if (oldestKey !== undefined) attempts.delete(oldestKey);
      }
    }
    const current = attempts.get(key);
    if (!current || now - current.startedAt >= windowMs) {
      attempts.set(key, { count: 1, startedAt: now });
      return;
    }
    attempts.set(key, { ...current, count: current.count + 1 });
  }

  function clear(req) {
    attempts.delete(clientKey(req));
  }

  return { canAttempt, recordFailure, clear };
}
