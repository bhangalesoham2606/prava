import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildMysqlPoolConfig } from "./_core/databaseConfig.js";
import { verifyDatabaseSchema, inMemoryUsers, resetInMemoryStateToCleanDefaults } from "./db.js";
import { loginStep1 } from "./controllers/auth.controller.js";

describe("Database pool & SSL configuration", () => {
  it("normalizes ssl-mode=REQUIRED into mysql2 ssl config and strips unsupported query params", () => {
    const config = buildMysqlPoolConfig("mysql://user:pass@switchyard.proxy.rlwy.net:12345/railway?ssl-mode=REQUIRED", {});
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
    expect(config.uri).not.toContain("ssl-mode");
    expect(config.waitForConnections).toBe(true);
    expect(config.enableKeepAlive).toBe(true);
  });

  it("enforces strict certificate verification when ssl-mode=VERIFY_IDENTITY or DB_SSL_REJECT_UNAUTHORIZED=true", () => {
    const verifyIdentity = buildMysqlPoolConfig("mysql://u:p@host:3306/db?ssl-mode=VERIFY_IDENTITY", {});
    expect(verifyIdentity.ssl).toEqual({ rejectUnauthorized: true });

    const envStrict = buildMysqlPoolConfig("mysql://u:p@host:3306/db", {
      DB_SSL: "true",
      DB_SSL_REJECT_UNAUTHORIZED: "true",
    });
    expect(envStrict.ssl).toEqual({ rejectUnauthorized: true });
  });

  it("omits ssl when explicitly disabled", () => {
    const config = buildMysqlPoolConfig("mysql://u:p@localhost:3306/prava?ssl=false", {});
    expect(config.ssl).toBeUndefined();
  });
});

describe("Database schema readiness verification", () => {
  it("reports missing tables and columns accurately", async () => {
    const mockDb = {
      execute: vi.fn().mockResolvedValue([[
        { tableName: "users", columnName: "id" },
        { tableName: "users", columnName: "openId" },
        { tableName: "users", columnName: "email" },
        // missing phone, passwordHash, passwordSalt, role, accountStatus, and otpChallenges table
      ]]),
    };

    const result = await verifyDatabaseSchema(mockDb);
    expect(result.ok).toBe(false);
    expect(result.missing).toContain("users.accountStatus");
    expect(result.missing).toContain("users.passwordHash");
    expect(result.missing).toContain("otpChallenges");
  });

  it("returns ok=true when all required auth tables and columns are present", async () => {
    const rows = [
      ...["id", "openId", "email", "phone", "passwordHash", "passwordSalt", "role", "accountStatus"].map(c => ({ tableName: "users", columnName: c })),
      ...["id", "challengeId", "userId", "identifier", "otpHash", "otpSalt", "purpose", "method", "attempts", "expiresAt", "lastSentAt"].map(c => ({ tableName: "otpChallenges", columnName: c })),
      ...["id", "ownerUserId", "name", "status", "pan"].map(c => ({ tableName: "businesses", columnName: c })),
      ...["id", "businessId", "userId", "role"].map(c => ({ tableName: "businessMembers", columnName: c })),
    ];
    const mockDb = { execute: vi.fn().mockResolvedValue([rows]) };

    const result = await verifyDatabaseSchema(mockDb);
    expect(result).toEqual({ ok: true, missing: [], mode: "mysql" });
  });
});

describe("Governance migration idempotency", () => {
  it("0021_admin_governance.sql guards every ALTER TABLE and CREATE INDEX with information_schema", () => {
    const sqlPath = path.resolve(process.cwd(), "drizzle", "0021_admin_governance.sql");
    const content = fs.readFileSync(sqlPath, "utf8");
    expect(content).toContain("information_schema.COLUMNS");
    expect(content).toContain("information_schema.STATISTICS");
    expect(content).toContain("information_schema.TABLE_CONSTRAINTS");
    expect(content).not.toMatch(/^ALTER TABLE/m);
    expect(content).not.toMatch(/^CREATE INDEX/m);
  });
});

describe("Suspended account enforcement in Business Sign In", () => {
  it("rejects suspended business accounts with 403 before issuing OTP", async () => {
    resetInMemoryStateToCleanDefaults();
    const demo = inMemoryUsers.get("user-demo@prava.io");
    demo.accountStatus = "suspended";

    try {
      await expect(
        loginStep1(
          { req: { headers: {}, socket: {} } },
          { identifier: "demo@prava.io", password: "any-password" }
        )
      ).rejects.toMatchObject({ statusCode: 403 });
    } finally {
      resetInMemoryStateToCleanDefaults();
    }
  });
});
