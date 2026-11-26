/**
 * Google Gen AI SDK wrapper for document extraction.
 *
 * The API key is read from the server environment only. It is never returned,
 * logged, or forwarded to the browser. Callers receive typed errors so the API
 * layer can answer with a useful status instead of a fabricated extraction.
 */
import { GoogleGenAI } from "@google/genai";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

export class OcrConfigurationError extends Error {
  constructor(message = "Gemini is not configured on the server.") {
    super(message);
    this.name = "OcrConfigurationError";
    this.code = "ocr_configuration_error";
    this.statusCode = 503;
  }
}

export class OcrProviderError extends Error {
  constructor(message, { code = "ocr_provider_error", statusCode = 502, retryable = false, cause = null } = {}) {
    super(message);
    this.name = "OcrProviderError";
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    if (cause) this.cause = cause;
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const AUTH_STATUS = new Set([401, 403]);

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
    );
  }
  return settings;
}

/** Removes anything key-shaped from provider error text before it is stored or shown. */
export function sanitizeProviderMessage(message) {
  return String(message || "")
    .replace(/key=[^&\s"']+/gi, "key=***")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "***")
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

/** Extracts the JSON object from a model response, tolerating code fences. */
export function parseJsonResponse(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new OcrProviderError("Gemini returned an empty response.", {
      code: "ocr_empty_response",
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
      { code: "ocr_malformed_response", cause: error },
    );
  }
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function clientFor(apiKey, ai) {
  if (ai) return ai;
  return new GoogleGenAI({ apiKey });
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
          { code: "ocr_blocked" },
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
      if (error instanceof OcrProviderError && !error.retryable && error.code !== "ocr_malformed_response") {
        throw error;
      }

      const status = errorStatus(error);
      const timeout = isTimeout(error);

      if (timeout) {
        if (attempt === maxRetries) {
          throw new OcrProviderError(
            `Gemini did not respond within ${Math.round(settings.timeoutMs / 1000)} seconds. The document has been flagged for manual review.`,
            { code: "ocr_timeout", statusCode: 504, retryable: false, cause: error },
          );
        }
      } else if (status && AUTH_STATUS.has(status)) {
        throw new OcrProviderError(
          "Gemini rejected the configured API key. Check GEMINI_API_KEY on the server.",
          { code: "ocr_auth_failed", statusCode: 502, cause: error },
        );
      } else if (status === 400 && schemaEnabled) {
        // The API rejected the schema. Retry once with JSON mime type only,
        // still expecting the same fields from the prompt.
        schemaEnabled = false;
        if (onRetry) onRetry({ attempt, reason: "schema_rejected", status });
        continue;
      } else if (status === 429) {
        if (attempt === maxRetries) {
          throw new OcrProviderError(
            "Gemini rate limit reached. Wait a moment and retry the extraction.",
            { code: "ocr_rate_limited", statusCode: 429, cause: error },
          );
        }
      } else if (status && !RETRYABLE_STATUS.has(status)) {
        throw new OcrProviderError(
          sanitizeProviderMessage(`Gemini extraction failed (${status}): ${error?.message || "unknown error"}`),
          { code: "ocr_provider_failed", statusCode: 502, cause: error },
        );
      } else if (attempt === maxRetries) {
        throw new OcrProviderError(
          sanitizeProviderMessage(`Gemini extraction failed after ${maxRetries + 1} attempts: ${error?.message || "unknown error"}`),
          { code: "ocr_provider_failed", statusCode: 502, cause: error },
        );
      }

      const backoff = Math.min(500 * 2 ** attempt, 8000);
      const jitter = Math.floor(Math.random() * 250);
      if (onRetry) onRetry({ attempt, reason: timeout ? "timeout" : `status_${status ?? "network"}`, backoffMs: backoff + jitter });
      await sleep(backoff + jitter);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof OcrProviderError
    ? lastError
    : new OcrProviderError("Gemini extraction failed.", { code: "ocr_provider_failed", cause: lastError });
}

export default {
  DEFAULT_GEMINI_MODEL,
  getGeminiSettings,
  isGeminiConfigured,
  assertGeminiConfigured,
  generateStructuredJson,
  parseJsonResponse,
  sanitizeProviderMessage,
  OcrConfigurationError,
  OcrProviderError,
};
