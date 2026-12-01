/**
 * Google Gen AI SDK wrapper for document extraction.
 *
 * The API key is read from the server environment only. It is never returned,
 * logged, or forwarded to the browser. Callers receive typed errors that carry
 * the *actual* reason Google returned, so the API layer can answer with an
 * actionable message instead of a fabricated extraction or a generic "invalid
 * key" that hides billing, API-enablement or key-restriction problems.
 */
import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_API_KEY_URL = "https://aistudio.google.com/apikey";
export const GEMINI_BILLING_URL = "https://aistudio.google.com/billing";
export const DEFAULT_HEALTH_CACHE_MS = Number(process.env.OCR_HEALTH_CACHE_MS) || 120000;

export class OcrConfigurationError extends Error {
  constructor(message = "Gemini is not configured on the server.", options = {}) {
    super(message);
    this.name = "OcrConfigurationError";
    this.code = options.code || "ocr_configuration_error";
    this.statusCode = options.statusCode || 503;
    if (options.hint) this.hint = options.hint;
    if (options.details) this.details = options.details;
  }
}

export class OcrProviderError extends Error {
  constructor(message, { code = "ocr_provider_error", statusCode = 502, retryable = false, cause = null, hint = null, details = null } = {}) {
    super(message);
    this.name = "OcrProviderError";
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    if (hint) this.hint = hint;
    if (details) this.details = details;
    if (cause) this.cause = cause;
  }
}

/**
 * Failure kinds. Each one is a distinct, user-actionable condition — never a
 * blanket "authentication failed".
 */
export const OCR_ERROR_CODES = Object.freeze({
  KEY_MISSING: "ocr_key_missing",
  KEY_INVALID: "ocr_key_invalid",
  KEY_RESTRICTED: "ocr_key_restricted",
  BILLING_REQUIRED: "ocr_billing_required",
  API_DISABLED: "ocr_api_disabled",
  PERMISSION_DENIED: "ocr_permission_denied",
  MODEL_NOT_FOUND: "ocr_model_not_found",
  QUOTA_EXHAUSTED: "ocr_quota_exhausted",
  BLOCKED: "ocr_blocked",
  TIMEOUT: "ocr_timeout",
  EMPTY_RESPONSE: "ocr_empty_response",
  MALFORMED_RESPONSE: "ocr_malformed_response",
  PROVIDER_FAILED: "ocr_provider_failed",
  // Local, no-billing providers (PDF text layer, Tesseract).
  LOCAL_UNAVAILABLE: "ocr_local_unavailable",
  LOCAL_NO_TEXT: "ocr_local_no_text",
  LOCAL_OCR_FAILED: "ocr_local_failed",
  PDF_RENDER_UNAVAILABLE: "ocr_pdf_render_unavailable",
});

/**
 * Configuration problems are deterministic: retrying the same key cannot help,
 * so they fail immediately with the actionable reason.
 */
export const OCR_CONFIGURATION_CODES = Object.freeze([
  OCR_ERROR_CODES.KEY_MISSING,
  OCR_ERROR_CODES.KEY_INVALID,
  OCR_ERROR_CODES.KEY_RESTRICTED,
  OCR_ERROR_CODES.BILLING_REQUIRED,
  OCR_ERROR_CODES.API_DISABLED,
  OCR_ERROR_CODES.PERMISSION_DENIED,
  OCR_ERROR_CODES.MODEL_NOT_FOUND,
]);

/**
 * Failures that will not fix themselves on a retry: the same key, project or
 * model will be refused again. Callers stop calling Gemini until an operator
 * acts, and fall back to the local OCR provider instead of hammering Google.
 */
export const OCR_PERMANENT_FAILURE_CODES = Object.freeze([
  OCR_ERROR_CODES.KEY_MISSING,
  OCR_ERROR_CODES.KEY_INVALID,
  OCR_ERROR_CODES.KEY_RESTRICTED,
  OCR_ERROR_CODES.BILLING_REQUIRED,
  OCR_ERROR_CODES.API_DISABLED,
  OCR_ERROR_CODES.PERMISSION_DENIED,
  OCR_ERROR_CODES.MODEL_NOT_FOUND,
]);

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export function getGeminiSettings(env = process.env) {
  const apiKey = String(env.GEMINI_API_KEY || "").trim();
  const model = String(env.GEMINI_MODEL || "").trim() || DEFAULT_GEMINI_MODEL;
  const timeoutMs = Number(env.GEMINI_TIMEOUT_MS) || 120000;
  const maxRetries = Number.isFinite(Number(env.GEMINI_MAX_RETRIES))
    ? Math.max(0, Math.min(5, Number(env.GEMINI_MAX_RETRIES)))
    : 3;
  return { apiKey, model, timeoutMs, maxRetries };
}

export function isGeminiConfigured(env = process.env) {
  return getGeminiSettings(env).apiKey.length > 0;
}

export function assertGeminiConfigured(env = process.env) {
  const settings = getGeminiSettings(env);
  if (!settings.apiKey) {
    throw new OcrConfigurationError(
      "GEMINI_API_KEY is not configured on the server. Set it in the environment before uploading documents for extraction.",
      {
        code: OCR_ERROR_CODES.KEY_MISSING,
        hint: `Add GEMINI_API_KEY to the server environment (${GEMINI_API_KEY_URL}) and restart the service.`,
      },
    );
  }
  return settings;
}

/** A truncated SHA-256 of the key, so operators can tell *which* key is live. */
export function keyFingerprint(apiKey) {
  const value = String(apiKey || "").trim();
  if (!value) return null;
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

/** Removes anything key-shaped from provider error text before it is stored or shown. */
export function sanitizeProviderMessage(message) {
  return String(message || "")
    .replace(/key=[^&\s"']+/gi, "key=***")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "***")
    // Google AI Studio also issues "AQ." style keys.
    .replace(/\bAQ\.[A-Za-z0-9_-]{8,}/g, "***")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer ***");
}

function errorStatus(error) {
  const candidates = [error?.status, error?.code, error?.response?.status, error?.error?.code];
  for (const candidate of candidates) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value >= 100 && value < 600) return value;
  }
  return null;
}

function isTimeout(error) {
  return (
    error?.name === "AbortError" ||
    error?.name === "TimeoutError" ||
    /timed?\s*out|aborted/i.test(String(error?.message || ""))
  );
}

/**
 * The SDK puts the provider's JSON error body into `error.message`.
 * Parsing it is what lets us separate an invalid key from a disabled API, a
 * restricted key, a project without billing, an unknown model or quota.
 */
export function parseProviderErrorBody(error) {
  const raw = String(error?.message || "");
  const start = raw.indexOf("{");
  if (start >= 0) {
    try {
      const body = JSON.parse(raw.slice(start));
      const detail = body?.error;
      if (detail && typeof detail === "object") {
        const details = Array.isArray(detail.details) ? detail.details : [];
        const info = details.find(entry => entry && typeof entry.reason === "string") || null;
        const metadata = info?.metadata && typeof info.metadata === "object" ? info.metadata : {};
        return {
          httpStatus: Number(detail.code) || null,
          providerStatus: typeof detail.status === "string" ? detail.status : null,
          reason: typeof info?.reason === "string" ? info.reason : null,
          providerMessage: typeof detail.message === "string" ? detail.message : null,
          service: typeof metadata.service === "string" ? metadata.service : null,
        };
      }
    } catch {
      // Not a Google error body (proxy/transport failure); keep the raw text as a hint.
    }
  }
  return { httpStatus: null, providerStatus: null, reason: null, providerMessage: raw || null, service: null };
}

/**
 * Turns a thrown SDK/transport error into a precise, actionable failure.
 *
 * @returns {{code:string,statusCode:number,retryable:boolean,message:string,hint:string,details:object}}
 */
export function classifyGeminiFailure(error, { model = null } = {}) {
  const body = parseProviderErrorBody(error);
  const httpStatus = errorStatus(error) ?? body.httpStatus;
  const reason = String(body.reason || "").toUpperCase();
  const providerStatus = String(body.providerStatus || "").toUpperCase();
  const text = `${body.providerMessage || ""} ${String(error?.message || "")}`;
  const quotedModel = model ? `"${model}"` : "the configured model";
  const providerSaid = body.providerMessage
    ? ` Provider said: "${sanitizeProviderMessage(body.providerMessage)}"`
    : "";
  const details = {
    httpStatus,
    providerStatus: body.providerStatus,
    providerReason: body.reason,
    service: body.service,
    model,
  };

  if (isTimeout(error)) {
    return {
      code: OCR_ERROR_CODES.TIMEOUT,
      statusCode: 504,
      retryable: true,
      message: "Gemini did not respond before the extraction timeout.",
      hint: "Retry the extraction. If it keeps timing out, upload a smaller document.",
      details,
    };
  }

  // A malformed or empty model response is transient; it is retried upstream.
  if (error instanceof OcrProviderError) {
    return {
      code: error.code,
      statusCode: error.statusCode,
      retryable: error.retryable,
      message: error.message,
      hint: error.hint || "Retry the extraction.",
      details,
    };
  }

  if (reason === "API_KEY_INVALID" || /api[_ ]key not valid|api_key_invalid/i.test(text)) {
    return {
      code: OCR_ERROR_CODES.KEY_INVALID,
      statusCode: 503,
      retryable: false,
      message: `Gemini rejected the value of GEMINI_API_KEY as an invalid or revoked API key (${httpStatus || 400} ${body.providerStatus || "INVALID_ARGUMENT"}).${providerSaid}`,
      hint: `Create a new key at ${GEMINI_API_KEY_URL}, replace GEMINI_API_KEY on the server, then retry the extraction.`,
      details,
    };
  }

  if (reason === "SERVICE_DISABLED" || /service_disabled|has not been used in project|api is not enabled|it is disabled/i.test(text)) {
    return {
      code: OCR_ERROR_CODES.API_DISABLED,
      statusCode: 503,
      retryable: false,
      message: `The Gemini API (generativelanguage.googleapis.com) is not enabled for the project that owns GEMINI_API_KEY (${httpStatus || 403} ${body.providerStatus || "PERMISSION_DENIED"}).${providerSaid}`,
      hint: `Enable the Generative Language API for that project in the Google Cloud console, then retry the extraction.`,
      details,
    };
  }

  if (
    /^API_KEY_(HTTP_REFERRER|IP_ADDRESS|SERVICE|ANDROID|IOS|BROWSER)_BLOCKED$/.test(reason) ||
    /requests from (this api key|referer|this ip).*blocked|api key (is )?restricted|api key restrictions/i.test(text)
  ) {
    return {
      code: OCR_ERROR_CODES.KEY_RESTRICTED,
      statusCode: 503,
      retryable: false,
      message: `Google blocked GEMINI_API_KEY for this server-side request because the key has application restrictions (${httpStatus || 403} ${body.providerStatus || "PERMISSION_DENIED"}).${providerSaid}`,
      hint: "Remove the HTTP-referrer/IP restriction on the key, or use an unrestricted server key, then retry the extraction.",
      details,
    };
  }

  // Billing / project entitlement: the key authenticates, generation is refused.
  if (
    /free tier is not available|billing|project-unavailable|not available for this project|requires a billing account/i.test(text) &&
    (httpStatus === 403 || providerStatus === "PERMISSION_DENIED")
  ) {
    return {
      code: OCR_ERROR_CODES.BILLING_REQUIRED,
      statusCode: 503,
      retryable: false,
      message: `Gemini accepted the API key, but Google refused to generate content for the project that owns it: that project has no usable Gemini API entitlement (403 PERMISSION_DENIED).${providerSaid}`,
      hint: `Enable billing for the Google Cloud project attached to GEMINI_API_KEY at ${GEMINI_BILLING_URL}, or use a key from a project with Gemini API access. The key itself is valid and does not need to change.`,
      details,
    };
  }

  if (httpStatus === 404 || reason === "NOT_FOUND" || /model is not found|is not found for api version|not supported for/i.test(text)) {
    return {
      code: OCR_ERROR_CODES.MODEL_NOT_FOUND,
      statusCode: 503,
      retryable: false,
      message: `Gemini does not expose the model ${quotedModel} for this API key (404 NOT_FOUND).${providerSaid}`,
      hint: `Set GEMINI_MODEL to a model your key can use — for example "${DEFAULT_GEMINI_MODEL}" — and restart the service.`,
      details,
    };
  }

  if (httpStatus === 429 || reason === "RESOURCE_EXHAUSTED") {
    return {
      code: OCR_ERROR_CODES.QUOTA_EXHAUSTED,
      statusCode: 429,
      retryable: true,
      message: `Gemini refused the request because the quota for ${quotedModel} is exhausted (429 RESOURCE_EXHAUSTED).${providerSaid}`,
      hint: "Wait for the quota window to reset or raise the quota for the project, then retry the extraction.",
      details,
    };
  }

  if (httpStatus === 401 || providerStatus === "UNAUTHENTICATED") {
    return {
      code: OCR_ERROR_CODES.KEY_INVALID,
      statusCode: 503,
      retryable: false,
      message: `Gemini did not accept the credentials in GEMINI_API_KEY (401 UNAUTHENTICATED).${providerSaid}`,
      hint: `Create a new key at ${GEMINI_API_KEY_URL}, update GEMINI_API_KEY, then retry the extraction.`,
      details,
    };
  }

  if (httpStatus === 403 || providerStatus === "PERMISSION_DENIED") {
    return {
      code: OCR_ERROR_CODES.PERMISSION_DENIED,
      statusCode: 503,
      retryable: false,
      message: `Google denied the Gemini request for the project that owns GEMINI_API_KEY (403 PERMISSION_DENIED).${providerSaid}`,
      hint: "Check that the Generative Language API is enabled and that the key belongs to a project allowed to call it, then retry.",
      details,
    };
  }

  return {
    code: OCR_ERROR_CODES.PROVIDER_FAILED,
    statusCode: httpStatus === 400 ? 502 : 502,
    retryable: Boolean(httpStatus && RETRYABLE_STATUS.has(httpStatus)),
    message: sanitizeProviderMessage(
      `Gemini extraction failed${httpStatus ? ` (${httpStatus})` : ""}: ${body.providerMessage || error?.message || "unknown error"}`,
    ),
    hint: "Retry the extraction. If the failure repeats, check the server logs for the recorded Gemini error code.",
    details,
  };
}

/**
 * Logs a failure without ever writing the API key, the request URL or the
 * raw provider body. Only the classified code, the provider's status/reason and
 * a key fingerprint are recorded.
 */
export function logOcrFailure(failure, { model = null, apiKey = null, attempt = null } = {}) {
  const fields = [
    `code=${failure?.code || OCR_ERROR_CODES.PROVIDER_FAILED}`,
    `httpStatus=${failure?.details?.httpStatus ?? "n/a"}`,
    `providerStatus=${failure?.details?.providerStatus ?? "n/a"}`,
    `providerReason=${failure?.details?.providerReason ?? "n/a"}`,
    `model=${model ?? "n/a"}`,
    `key=${apiKey ? `configured(fingerprint=${keyFingerprint(apiKey)})` : "missing"}`,
  ];
  if (attempt !== null) fields.push(`attempt=${attempt}`);
  console.warn(`[OCR] Gemini request failed: ${fields.join(" ")}`);
}

/** Extracts the JSON object from a model response, tolerating code fences. */
export function parseJsonResponse(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new OcrProviderError("Gemini returned an empty response.", {
      code: OCR_ERROR_CODES.EMPTY_RESPONSE,
      retryable: true,
    });
  }
  let candidate = text.trim();
  if (candidate.startsWith("```")) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  }
  if (!candidate.startsWith("{")) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) candidate = candidate.slice(start, end + 1);
  }
  try {
    return JSON.parse(candidate);
  } catch (error) {
    throw new OcrProviderError(
      "Gemini returned malformed JSON that could not be parsed. The document has been flagged for manual review.",
      { code: OCR_ERROR_CODES.MALFORMED_RESPONSE, cause: error },
    );
  }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function clientFor(apiKey, ai) {
  if (ai) return ai;
  // Pin the Gemini API backend. An unrelated GOOGLE_GENAI_USE_VERTEXAI variable
  // in the deployment environment would otherwise silently switch the SDK to
  // Vertex AI, which does not accept plain API keys and fails authentication.
  return new GoogleGenAI({ apiKey, vertexai: false });
}

function providerError(failure, { cause = null, model = null, apiKey = null, attempt = null } = {}) {
  logOcrFailure(failure, { model, apiKey, attempt });
  return new OcrProviderError(failure.message, {
    code: failure.code,
    statusCode: failure.statusCode,
    retryable: failure.retryable,
    hint: failure.hint,
    details: failure.details,
    cause,
  });
}

/**
 * Calls Gemini once (with retries) and returns parsed JSON.
 *
 * @param {object} params
 * @param {Array<object>} params.parts Gemini content parts.
 * @param {string} params.systemInstruction
 * @param {object|null} params.responseSchema
 * @param {object} [params.settings] Result of getGeminiSettings().
 * @param {object} [params.ai] Injected client (tests / custom transport).
 * @param {(info:object)=>void} [params.onRetry]
 */
export async function generateStructuredJson({
  parts,
  systemInstruction,
  responseSchema,
  settings = getGeminiSettings(),
  ai = null,
  onRetry = null,
}) {
  if (!settings.apiKey && !ai) {
    throw new OcrConfigurationError(
      "GEMINI_API_KEY is not configured on the server. Set it in the environment before uploading documents for extraction.",
      {
        code: OCR_ERROR_CODES.KEY_MISSING,
        hint: `Add GEMINI_API_KEY to the server environment (${GEMINI_API_KEY_URL}) and restart the service.`,
      },
    );
  }

  const client = clientFor(settings.apiKey, ai);
  const model = settings.model;
  const maxRetries = settings.maxRetries;
  let schemaEnabled = Boolean(responseSchema);
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), settings.timeoutMs);

    try {
      const response = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction,
          temperature: 0,
          responseMimeType: "application/json",
          ...(schemaEnabled ? { responseSchema } : {}),
          abortSignal: controller.signal,
        },
      });

      const finishReason = response?.candidates?.[0]?.finishReason;
      if (finishReason && ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT"].includes(finishReason)) {
        throw new OcrProviderError(
          `Gemini refused to read this document (${finishReason}). Upload a clearer copy or enter the values manually.`,
          { code: OCR_ERROR_CODES.BLOCKED, hint: "Upload a clearer copy of the document." },
        );
      }

      const text = response?.text ?? (response?.candidates?.[0]?.content?.parts || [])
        .map(part => part?.text)
        .filter(Boolean)
        .join("");

      const parsed = parseJsonResponse(text);
      return {
        json: parsed,
        rawText: typeof text === "string" ? text : "",
        model: response?.modelVersion || model,
        usage: response?.usageMetadata || null,
      };
    } catch (error) {
      lastError = error;

      if (error instanceof OcrConfigurationError) throw error;

      const backoff = Math.min(500 * 2 ** attempt, 8000);
      const jitter = Math.floor(Math.random() * 250);

      if (error instanceof OcrProviderError) {
        // A blocked document is final; malformed/empty responses are worth retrying.
        if (!error.retryable) throw error;
        if (attempt === maxRetries) throw error;
        if (onRetry) onRetry({ attempt, reason: error.code, backoffMs: backoff + jitter });
        await sleep(backoff + jitter);
        continue;
      }

      const failure = classifyGeminiFailure(error, { model });

      if (OCR_CONFIGURATION_CODES.includes(failure.code)) {
        throw providerError(failure, { cause: error, model, apiKey: settings.apiKey, attempt });
      }

      // The API rejected the response schema. Retry once in JSON mode only,
      // still expecting the same fields from the prompt.
      if (failure.details.httpStatus === 400 && schemaEnabled) {
        schemaEnabled = false;
        if (onRetry) onRetry({ attempt, reason: "schema_rejected", status: 400 });
        continue;
      }

      if (failure.retryable && attempt < maxRetries) {
        if (onRetry) onRetry({ attempt, reason: failure.code, backoffMs: backoff + jitter });
        await sleep(backoff + jitter);
        continue;
      }

      throw providerError(failure, { cause: error, model, apiKey: settings.apiKey, attempt });
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof OcrProviderError
    ? lastError
    : new OcrProviderError("Gemini extraction failed.", { code: OCR_ERROR_CODES.PROVIDER_FAILED, cause: lastError });
}

const healthCache = new Map();

/** Test helper: forgets cached health probes. */
export function resetGeminiHealthCache() {
  healthCache.clear();
}

/**
 * Live Gemini configuration check.
 *
 * Confirms whether a key is configured (never its value), fingerprints it, and
 * probes the real API so a billing / disabled-API / restricted-key / unknown
 * model problem is reported before a user uploads anything.
 *
 * @returns {Promise<object>} sanitized status — safe to send to the browser.
 */
export async function checkGeminiHealth({ env = process.env, ai = null, force = false, now = Date.now() } = {}) {
  const settings = getGeminiSettings(env);

  if (!settings.apiKey) {
    return {
      provider: "gemini_cloud",
      configured: false,
      keyConfigured: false,
      keyFingerprint: null,
      model: settings.model,
      ok: false,
      status: "not_configured",
      code: OCR_ERROR_CODES.KEY_MISSING,
      message: "GEMINI_API_KEY is not configured on the server, so documents cannot be read by Gemini.",
      hint: `Add GEMINI_API_KEY to the server environment (${GEMINI_API_KEY_URL}) and restart the service.`,
      checkedAt: new Date(now).toISOString(),
      cached: false,
    };
  }

  const fingerprint = keyFingerprint(settings.apiKey);
  const cacheKey = `${fingerprint}:${settings.model}`;
  const cached = healthCache.get(cacheKey);
  if (!force && cached && now - cached.checkedAtMs < DEFAULT_HEALTH_CACHE_MS) {
    return { ...cached.value, cached: true };
  }

  const client = clientFor(settings.apiKey, ai);

  try {
    // models.get proves the key + model resolve; the one-token generation proves
    // the project is actually entitled to generate, which is what billing and
    // API-enablement problems block.
    await client.models.get({ model: settings.model });
    await client.models.generateContent({
      model: settings.model,
      contents: [{ role: "user", parts: [{ text: "Reply with the single word: ok" }] }],
      config: { temperature: 0, maxOutputTokens: 1 },
    });

    const value = {
      provider: "gemini_cloud",
      configured: true,
      keyConfigured: true,
      keyFingerprint: fingerprint,
      model: settings.model,
      ok: true,
      status: "ready",
      code: null,
      message: `Google Gemini (${settings.model}) accepted a live test request.`,
      hint: null,
      checkedAt: new Date(now).toISOString(),
      cached: false,
    };
    healthCache.set(cacheKey, { checkedAtMs: now, value });
    return value;
  } catch (error) {
    const failure = classifyGeminiFailure(error, { model: settings.model });
    logOcrFailure(failure, { model: settings.model, apiKey: settings.apiKey });

    const value = {
      provider: "gemini_cloud",
      configured: true,
      keyConfigured: true,
      keyFingerprint: fingerprint,
      model: settings.model,
      ok: false,
      status: failure.code === OCR_ERROR_CODES.MODEL_NOT_FOUND ? "model_unavailable" : "error",
      code: failure.code,
      message: failure.message,
      hint: failure.hint,
      providerStatus: failure.details.providerStatus,
      httpStatus: failure.details.httpStatus,
      checkedAt: new Date(now).toISOString(),
      cached: false,
    };
    healthCache.set(cacheKey, { checkedAtMs: now, value });
    return value;
  }
}

export default {
  DEFAULT_GEMINI_MODEL,
  OCR_ERROR_CODES,
  OCR_CONFIGURATION_CODES,
  OCR_PERMANENT_FAILURE_CODES,
  getGeminiSettings,
  isGeminiConfigured,
  assertGeminiConfigured,
  generateStructuredJson,
  parseJsonResponse,
  parseProviderErrorBody,
  classifyGeminiFailure,
  sanitizeProviderMessage,
  keyFingerprint,
  logOcrFailure,
  checkGeminiHealth,
  resetGeminiHealthCache,
  OcrConfigurationError,
  OcrProviderError,
};
