import { describe, expect, it, vi } from "vitest";
import { HttpError } from "../shared/_core/errors.js";
import { sendError } from "./_core/middleware.js";

/**
 * The login screen can only show actionable delivery guidance if the API keeps
 * the error's code/hint intact. These tests pin that contract.
 */

function mockRes() {
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe("Error payload contract", () => {
  it("keeps code and hint on HttpError", () => {
    const error = new HttpError(500, "Delivery blocked", {
      code: "EMAIL_PORT_BLOCKED",
      hint: "Use a paid instance or an unblocked SMTP port",
      details: { port: 587 },
    });
    expect(error.statusCode).toBe(500);
    expect(error.code).toBe("EMAIL_PORT_BLOCKED");
    expect(error.hint).toBe("Use a paid instance or an unblocked SMTP port");
    expect(error.details).toEqual({ port: 587 });
  });

  it("stays backwards compatible with two-argument errors", () => {
    const error = new HttpError(400, "Bad input");
    expect(error.statusCode).toBe(400);
    expect(error.message).toBe("Bad input");
    expect(error.code).toBeUndefined();
  });

  it("serialises code and hint into the API error body", () => {
    const res = mockRes();
    sendError(res, new HttpError(500, "Verification email could not be delivered.", {
      code: "EMAIL_SMTP_AUTH_FAILED",
      hint: "Use a 16-character App Password.",
    }), 500);

    expect(res.statusCode).toBe(500);
    expect(res.body.error.message).toBe("Verification email could not be delivered.");
    expect(res.body.error.code).toBe("EMAIL_SMTP_AUTH_FAILED");
    expect(res.body.error.hint).toContain("App Password");
  });

  it("omits absent fields instead of sending nulls", () => {
    const res = mockRes();
    sendError(res, new HttpError(401, "Unauthorized"), 401);
    expect(res.body.error).toEqual({ message: "Unauthorized" });
    expect("code" in res.body.error).toBe(false);
  });

  it("sanitizes Drizzle connection errors into a safe 503 without exposing raw SQL or params", () => {
    const res = mockRes();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const dbErr = new Error(
        "Failed query: select `id`, `accountStatus` from `users` where `users`.`openId` = ? limit ? params: google_106553220280006595227,1"
      );
      dbErr.cause = Object.assign(new Error("Connection lost: The server closed the connection."), {
        code: "PROTOCOL_CONNECTION_LOST",
        fatal: true,
      });

      // Even when an auth route passes 401 fallback, connection errors surface as 503.
      sendError(res, dbErr, 401);

      expect(res.statusCode).toBe(503);
      expect(res.body.error.message).toBe(
        "Database service is temporarily unavailable. Please try again in a moment."
      );
      expect(res.body.error.message).not.toContain("Failed query");
      expect(res.body.error.message).not.toContain("google_106553220280006595227");
      expect(consoleSpy).toHaveBeenCalledWith(
        "[Database] Query failure:",
        expect.objectContaining({ code: "PROTOCOL_CONNECTION_LOST" })
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("sanitizes Drizzle SQL schema errors into a safe 500 without leaking table columns", () => {
    const res = mockRes();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const dbErr = new Error(
        "Failed query: select `id`, `accountStatus` from `users` where `users`.`openId` = ? limit ? params: google_123,1"
      );
      dbErr.cause = Object.assign(new Error("Unknown column 'accountStatus' in 'field list'"), {
        code: "ER_BAD_FIELD_ERROR",
        errno: 1054,
        sqlState: "42S22",
        sqlMessage: "Unknown column 'accountStatus' in 'field list'",
      });

      sendError(res, dbErr, 401);

      expect(res.statusCode).toBe(500);
      expect(res.body.error.message).not.toContain("Failed query");
      expect(res.body.error.message).not.toContain("accountStatus");
      expect(res.body.error.message).not.toContain("google_123");
      expect(consoleSpy).toHaveBeenCalledWith(
        "[Database] Query failure:",
        expect.objectContaining({
          code: "ER_BAD_FIELD_ERROR",
          errno: 1054,
          sqlState: "42S22",
        })
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });
});
