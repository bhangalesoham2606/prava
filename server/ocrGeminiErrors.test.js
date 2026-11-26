import { beforeEach, describe, expect, it } from "vitest";
import {
  OCR_ERROR_CODES,
  checkGeminiHealth,
  classifyGeminiFailure,
  generateStructuredJson,
  resetGeminiHealthCache,
  sanitizeProviderMessage,
} from "./services/geminiClient.js";
import { extractFinancialDocument } from "./services/documentExtraction.js";

/**
 * Production Gemini failures must be reported as what Google actually said.
 * In particular a 403 PERMISSION_DENIED (billing / disabled API / restricted
 * key) is NOT an invalid API key, and a failed request must never produce a
 * fabricated extraction.
 */

const LIVE_KEY = "AQ.Ab8RN6EXAMPLEKEYVALUE000000000000000000";
const SETTINGS = { apiKey: LIVE_KEY, model: "gemini-2.5-flash", timeoutMs: 2000, maxRetries: 2 };

function apiError(status, body) {
  const error = new Error(typeof body === "string" ? body : JSON.stringify(body));
  error.name = "ApiError";
  error.status = status;
  return error;
}

const BILLING_BODY = {
  error: {
    code: 403,
    message:
      "The Gemini API free tier is not available for this project. To use the Gemini API, please set up billing to upgrade to the paid tier at https://aistudio.google.com/billing. For more information, see https://ai.google.dev/gemini-api/docs/troubleshooting#project-unavailable.",
    status: "PERMISSION_DENIED",
  },
};

const INVALID_KEY_BODY = {
  error: {
    code: 400,
    message: "API key not valid. Please pass a valid API key.",
    status: "INVALID_ARGUMENT",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        reason: "API_KEY_INVALID",
        domain: "googleapis.com",
        metadata: { service: "generativelanguage.googleapis.com" },
      },
    ],
  },
};

const DISABLED_BODY = {
  error: {
    code: 403,
    message:
      "Generative Language API has not been used in project 123456789 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/generativelanguage.googleapis.com/overview?project=123456789 then retry.",
    status: "PERMISSION_DENIED",
    details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" }],
  },
};

const RESTRICTED_BODY = {
  error: {
    code: 403,
    message: "Requests from this API key are blocked.",
    status: "PERMISSION_DENIED",
    details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_SERVICE_BLOCKED" }],
  },
};

const MODEL_BODY = {
  error: { code: 404, message: "Model is not found: models/gemini-9.9-nope for api version v1", status: "NOT_FOUND" },
};

const QUOTA_BODY = {
  error: {
    code: 429,
    message: "Resource has been exhausted (e.g. check quota).",
    status: "RESOURCE_EXHAUSTED",
    details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "RESOURCE_EXHAUSTED" }],
  },
};

describe("Gemini failure classification (production auth diagnostics)", () => {
  it("classifies the deployed 403 as a project billing/entitlement problem, not an invalid key", () => {
    const failure = classifyGeminiFailure(apiError(403, BILLING_BODY), { model: "gemini-2.5-flash" });

    expect(failure.code).toBe(OCR_ERROR_CODES.BILLING_REQUIRED);
    expect(failure.statusCode).toBe(503);
    expect(failure.retryable).toBe(false);
    expect(failure.details.httpStatus).toBe(403);
    expect(failure.details.providerStatus).toBe("PERMISSION_DENIED");
    expect(failure.message).toMatch(/free tier|entitlement|billing/i);
    expect(failure.hint).toMatch(/billing/i);
    // The misleading production wording must be gone.
    expect(failure.message).not.toMatch(/rejected the configured API key/i);
    expect(failure.message).not.toMatch(/invalid or revoked/i);
  });

  it("still recognises a genuinely invalid API key", () => {
    const failure = classifyGeminiFailure(apiError(400, INVALID_KEY_BODY));

    expect(failure.code).toBe(OCR_ERROR_CODES.KEY_INVALID);
    expect(failure.details.providerReason).toBe("API_KEY_INVALID");
    expect(failure.message).toMatch(/invalid or revoked/i);
    expect(failure.hint).toMatch(/aistudio\.google\.com\/apikey/);
  });

  it("separates a disabled Generative Language API from an invalid key", () => {
    const failure = classifyGeminiFailure(apiError(403, DISABLED_BODY));

    expect(failure.code).toBe(OCR_ERROR_CODES.API_DISABLED);
    expect(failure.message).toMatch(/not enabled/i);
    expect(failure.hint).toMatch(/Enable the Generative Language API/i);
  });

  it("separates key restrictions from an invalid key", () => {
    const failure = classifyGeminiFailure(apiError(403, RESTRICTED_BODY));

    expect(failure.code).toBe(OCR_ERROR_CODES.KEY_RESTRICTED);
    expect(failure.message).toMatch(/restrictions/i);
  });

  it("reports an unavailable GEMINI_MODEL as a model problem", () => {
    const failure = classifyGeminiFailure(apiError(404, MODEL_BODY), { model: "gemini-9.9-nope" });

    expect(failure.code).toBe(OCR_ERROR_CODES.MODEL_NOT_FOUND);
    expect(failure.message).toContain("gemini-9.9-nope");
    expect(failure.hint).toMatch(/GEMINI_MODEL/);
  });

  it("reports quota exhaustion as retryable", () => {
    const failure = classifyGeminiFailure(apiError(429, QUOTA_BODY));

    expect(failure.code).toBe(OCR_ERROR_CODES.QUOTA_EXHAUSTED);
    expect(failure.statusCode).toBe(429);
    expect(failure.retryable).toBe(true);
  });

  it("never leaks key material through sanitised provider text", () => {
    const raw = `key=${LIVE_KEY} AIzaSyDxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx and AQ.Ab8RN6SECRETVALUE123456`;
    const cleaned = sanitizeProviderMessage(raw);

    expect(cleaned).not.toContain(LIVE_KEY);
    expect(cleaned).not.toContain("AIzaSyDxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
    expect(cleaned).not.toContain("AQ.Ab8RN6SECRETVALUE123456");
  });
});

describe("Gemini request handling", () => {
  it("fails fast (no pointless retries) with the classified billing reason", async () => {
    let calls = 0;
    const ai = {
      models: {
        generateContent: async () => {
          calls += 1;
          throw apiError(403, BILLING_BODY);
        },
      },
    };

    await expect(
      generateStructuredJson({
        parts: [{ text: "read this" }],
        systemInstruction: "test",
        responseSchema: null,
        settings: SETTINGS,
        ai,
      }),
    ).rejects.toMatchObject({
      code: OCR_ERROR_CODES.BILLING_REQUIRED,
      statusCode: 503,
      retryable: false,
      hint: expect.stringMatching(/billing/i),
    });

    expect(calls).toBe(1);
  });

  it("never turns a provider failure into an extraction result", async () => {
    const ai = {
      models: {
        generateContent: async () => {
          throw apiError(403, BILLING_BODY);
        },
      },
    };

    await expect(
      extractFinancialDocument({
        bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
        mimeType: "image/png",
        originalName: "bill.png",
        deps: {
          settings: SETTINGS,
          generate: args => generateStructuredJson({ ...args, ai }),
        },
      }),
    ).rejects.toMatchObject({ code: OCR_ERROR_CODES.BILLING_REQUIRED });
  });
});

describe("Gemini OCR configuration health check", () => {
  beforeEach(() => resetGeminiHealthCache());

  it("reports a configured key without ever returning it", async () => {
    const ai = {
      models: {
        get: async () => ({ name: "models/gemini-2.5-flash" }),
        generateContent: async () => ({ text: "ok" }),
      },
    };

    const status = await checkGeminiHealth({ env: { GEMINI_API_KEY: LIVE_KEY }, ai, force: true });

    expect(status.ok).toBe(true);
    expect(status.configured).toBe(true);
    expect(status.keyConfigured).toBe(true);
    expect(status.provider).toBe("gemini_cloud");
    expect(status.keyFingerprint).toHaveLength(12);
    expect(JSON.stringify(status)).not.toContain(LIVE_KEY);
  });

  it("surfaces the real reason when generation is blocked but the key resolves", async () => {
    const ai = {
      models: {
        // Mirrors production: models.get succeeds, generation is refused.
        get: async () => ({ name: "models/gemini-2.5-flash" }),
        generateContent: async () => {
          throw apiError(403, BILLING_BODY);
        },
      },
    };

    const status = await checkGeminiHealth({ env: { GEMINI_API_KEY: LIVE_KEY }, ai, force: true });

    expect(status.ok).toBe(false);
    expect(status.keyConfigured).toBe(true);
    expect(status.code).toBe(OCR_ERROR_CODES.BILLING_REQUIRED);
    expect(status.message).toMatch(/entitlement|billing/i);
    expect(status.hint).toMatch(/billing/i);
    expect(JSON.stringify(status)).not.toContain(LIVE_KEY);
  });

  it("reports a missing key distinctly", async () => {
    const status = await checkGeminiHealth({ env: {}, force: true });

    expect(status.ok).toBe(false);
    expect(status.configured).toBe(false);
    expect(status.code).toBe(OCR_ERROR_CODES.KEY_MISSING);
    expect(status.message).toMatch(/GEMINI_API_KEY/);
  });

  it("recovers as soon as the key is fixed", async () => {
    const blocked = {
      models: {
        get: async () => ({ name: "models/gemini-2.5-flash" }),
        generateContent: async () => {
          throw apiError(403, BILLING_BODY);
        },
      },
    };
    const healthy = {
      models: {
        get: async () => ({ name: "models/gemini-2.5-flash" }),
        generateContent: async () => ({ text: "ok" }),
      },
    };

    const before = await checkGeminiHealth({ env: { GEMINI_API_KEY: LIVE_KEY }, ai: blocked, force: true });
    expect(before.ok).toBe(false);

    const after = await checkGeminiHealth({ env: { GEMINI_API_KEY: LIVE_KEY }, ai: healthy, force: true });
    expect(after.ok).toBe(true);
    expect(after.code).toBeNull();
  });
});

describe("extraction after the API key is fixed", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const PDF = Buffer.from(`%PDF-1.7\n${"pad".repeat(40)}\n%%EOF`);

  const textAnalysis = {
    pageCount: 1,
    pages: [{ pageNumber: 1, text: "TAX INVOICE ".repeat(10), charCount: 120, hasText: true, rotation: 0 }],
    hasSelectableText: true,
    isScanned: false,
    textCharCount: 120,
    totalText: "TAX INVOICE ".repeat(10),
    truncated: false,
  };

  const scannedAnalysis = {
    pageCount: 1,
    pages: [{ pageNumber: 1, text: "", charCount: 0, hasText: false, rotation: 0 }],
    hasSelectableText: false,
    isScanned: true,
    textCharCount: 0,
    totalText: "",
    truncated: false,
  };

  function payloadFor(documentType) {
    return {
      document_type: documentType,
      document_number: `${documentType.toUpperCase()}-2026-001`,
      document_date: "2026-04-01",
      currency: "INR",
      place_of_supply: "27-Maharashtra",
      supplier: { name: "Acme Traders", gstin: "27AAPFU0939F1ZV" },
      customer: { name: "Prava Enterprise" },
      amounts: { subtotal: 100, taxable_value: 100, cgst: 9, sgst: 9, grand_total: 118 },
      line_items: [{ description: "Item", quantity: 1, rate: 100, line_total: 100 }],
    };
  }

  const working = documentType => async args => ({
    json: payloadFor(documentType),
    rawText: JSON.stringify(payloadFor(documentType)),
    model: args.settings.model,
    usage: null,
  });

  const cases = [
    { label: "invoice image", documentType: "invoice", bytes: PNG, mimeType: "image/png", analysis: textAnalysis },
    { label: "purchase bill image", documentType: "bill", bytes: PNG, mimeType: "image/png", analysis: textAnalysis },
    { label: "receipt image", documentType: "receipt", bytes: PNG, mimeType: "image/png", analysis: textAnalysis },
    { label: "scanned PDF", documentType: "invoice", bytes: PDF, mimeType: "application/pdf", analysis: scannedAnalysis },
  ];

  for (const testCase of cases) {
    it(`extracts a ${testCase.label} once the key works`, async () => {
      const result = await extractFinancialDocument({
        bytes: testCase.bytes,
        mimeType: testCase.mimeType,
        originalName: `document-${testCase.documentType}`,
        deps: {
          settings: SETTINGS,
          analysePdf: async () => testCase.analysis,
          generate: working(testCase.documentType),
        },
      });

      expect(result.provider).toBe("google_gemini");
      expect(result.documentType).toBe(testCase.documentType);
      expect(result.total).toBe("118.00");
      expect(result.vendorName).toBe("Acme Traders");
      expect(result.verification.status).toBe("unverified");
    });
  }

  it("propagates the failure first, then succeeds on retry after the configuration is fixed", async () => {
    const blockedAi = {
      models: {
        generateContent: async () => {
          throw apiError(403, BILLING_BODY);
        },
      },
    };
    const base = {
      bytes: PNG,
      mimeType: "image/png",
      originalName: "retry-bill.png",
      deps: { settings: SETTINGS, analysePdf: async () => textAnalysis },
    };

    await expect(
      extractFinancialDocument({
        ...base,
        deps: { ...base.deps, generate: args => generateStructuredJson({ ...args, ai: blockedAi }) },
      }),
    ).rejects.toMatchObject({ code: OCR_ERROR_CODES.BILLING_REQUIRED });

    const retried = await extractFinancialDocument({
      ...base,
      deps: { ...base.deps, generate: working("bill") },
    });

    expect(retried.provider).toBe("google_gemini");
    expect(retried.documentType).toBe("bill");
    expect(retried.total).toBe("118.00");
  });
});
