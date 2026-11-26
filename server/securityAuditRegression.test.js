import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { COOKIE_NAME } from "../shared/const.js";
import { registerStorageProxy } from "./_core/storageProxy.js";
import { createAttemptTracker } from "./_core/security.js";
import { sdk } from "./_core/sdk.js";
import { getLiveWorkspaceContext } from "./assistant.js";
import { askCaCopilotRag } from "./caEngine.js";
import { changePassword } from "./controllers/user.controller.js";
import {
  getUserByOpenId,
  inMemoryBusinesses,
  inMemoryBusinessMembers,
  upsertUser,
} from "./db.js";
import { getGstFilingWorkbench } from "./gstFiling.js";
import { inMemoryDocuments } from "./operations.js";
import caEngineRouter from "./routes/caEngine.js";
import intelligenceRouter from "./routes/intelligence.js";
import { remindersRouter } from "./routes/reminders.js";
import {
  analyzeBooksCleanup,
  analyzeTdsWorkflow,
  reconcilePartyLedgers,
} from "./services/businessWorkflows.js";
import {
  __clearRemindersForTest,
  scheduleReminder,
} from "./services/reminderService.js";

const USER_A = {
  id: 9001,
  openId: "sec-audit-user-a",
  email: "seca@example.com",
  name: "Security User A",
  role: "owner",
};

const USER_B = {
  id: 9002,
  openId: "sec-audit-user-b",
  email: "secb@example.com",
  name: "Security User B",
  role: "owner",
};

const BIZ_A = 9101;
const BIZ_B = 9102;

let server;
let baseUrl;
let activeAuthUser = USER_A;

async function callJson(path, { method = "GET", body, cookie } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, payload };
}

beforeAll(async () => {
  await upsertUser(USER_A);
  await upsertUser(USER_B);

  const app = express();
  app.use(express.json());
  registerStorageProxy(app);

  // Authenticated app wrapper matching routes/index.js mount expectations
  const authed = (req, _res, next) => {
    req.user = activeAuthUser;
    next();
  };
  app.use("/api/intelligence", authed, intelligenceRouter);
  app.use("/api/reminders", authed, remindersRouter);
  app.use("/api/ca-engine", authed, caEngineRouter);

  await new Promise(resolve => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
});

beforeEach(() => {
  activeAuthUser = USER_A;
  __clearRemindersForTest();

  inMemoryBusinesses.push(
    {
      id: BIZ_A,
      ownerId: USER_A.id,
      name: "Alpha Engineering Pvt Ltd",
      businessType: "private_limited",
      currency: "INR",
      locale: "en-IN",
      taxSystem: "GST & Indian Direct Tax",
      gstin: "27AAACA1111A1Z5",
    },
    {
      id: BIZ_B,
      ownerId: USER_B.id,
      name: "Beta Logistics LLP",
      businessType: "llp",
      currency: "INR",
      locale: "en-IN",
      taxSystem: "GST & Indian Direct Tax",
      gstin: "29AAACB2222B1Z6",
    }
  );
  inMemoryBusinessMembers.push(
    { businessId: BIZ_A, userId: USER_A.id, role: "owner" },
    { businessId: BIZ_B, userId: USER_B.id, role: "owner" }
  );
});

afterEach(() => {
  __clearRemindersForTest();
  for (let i = inMemoryBusinesses.length - 1; i >= 0; i--) {
    if ([BIZ_A, BIZ_B].includes(inMemoryBusinesses[i]?.id)) {
      inMemoryBusinesses.splice(i, 1);
    }
  }
  for (let i = inMemoryBusinessMembers.length - 1; i >= 0; i--) {
    if ([BIZ_A, BIZ_B].includes(inMemoryBusinessMembers[i]?.businessId)) {
      inMemoryBusinessMembers.splice(i, 1);
    }
  }
  for (let i = inMemoryDocuments.length - 1; i >= 0; i--) {
    const bizId = inMemoryDocuments[i]?.document?.businessId ?? inMemoryDocuments[i]?.businessId;
    if ([BIZ_A, BIZ_B].includes(bizId)) {
      inMemoryDocuments.splice(i, 1);
    }
  }
});

describe("Security & Reliability Audit Regression Suite", () => {
  it("protects /api/storage/* against unauthenticated access, traversal, and cross-tenant reads", async () => {
    const unauthRes = await fetch(`${baseUrl}/api/storage/businesses/${BIZ_A}/invoices/sample.pdf`);
    expect(unauthRes.status).toBe(401);

    const tokenB = await sdk.createSessionToken(USER_B.openId, { name: USER_B.name });
    const cookieB = `${COOKIE_NAME}=${tokenB}`;

    const crossTenantRes = await fetch(
      `${baseUrl}/api/storage/businesses/${BIZ_A}/invoices/sample.pdf`,
      { headers: { Cookie: cookieB } }
    );
    expect(crossTenantRes.status).toBe(403);

    const traversalRes = await fetch(
      `${baseUrl}/api/storage/businesses/${BIZ_B}/..%2F..%2Fsecret.txt`,
      { headers: { Cookie: cookieB } }
    );
    expect([400, 403]).toContain(traversalRes.status);
  });

  it("enforces workspace ownership across /api/intelligence/* and handles numeric businessId safely", async () => {
    inMemoryDocuments.push({
      document: {
        id: 9501,
        businessId: BIZ_A,
        originalName: "consultancy.pdf",
        documentType: "invoice",
        status: "verified",
      },
      extraction: {
        documentId: 9501,
        businessId: BIZ_A,
        invoiceType: "purchase",
        vendorName: "Legal & Tax Advisory Services",
        invoiceNumber: "ADV-901",
        taxableValueMinor: 5000000,
        totalMinor: 5900000,
      },
    });

    activeAuthUser = USER_B;
    const forbiddenOverview = await callJson(`/api/intelligence/overview?businessId=${BIZ_A}`);
    expect(forbiddenOverview.status).toBe(403);
    const forbiddenTds = await callJson(`/api/intelligence/tds?businessId=${BIZ_A}`);
    expect(forbiddenTds.status).toBe(403);

    activeAuthUser = USER_A;
    const okTds = await callJson(`/api/intelligence/tds?businessId=${BIZ_A}`);
    expect(okTds.status).toBe(200);
    expect(okTds.payload.data).toHaveProperty("analysis");
    expect(okTds.payload.data).toHaveProperty("summary");

    const okHealth = await callJson(`/api/intelligence/health-score?businessId=${BIZ_A}`);
    expect(okHealth.status).toBe(200);
    expect(typeof okHealth.payload.data.overall).toBe("number");
  });

  it("enforces workspace ownership and Zod validation on /api/reminders/*", async () => {
    const bizAReminder = scheduleReminder({
      businessId: BIZ_A,
      type: "custom_reminder",
      title: "Private BIZ_A Tax Filing",
      message: "Check GSTR-3B for Alpha Engineering",
      dueDate: "2026-10-20",
      severity: "warning",
      sourceId: "audit_test_biz_a",
    });

    activeAuthUser = USER_B;
    const crossList = await callJson(`/api/reminders?businessId=${BIZ_A}`);
    expect(crossList.status).toBe(403);

    const crossDismiss = await callJson(`/api/reminders/${bizAReminder.id}/dismiss`, { method: "POST" });
    expect(crossDismiss.status).toBe(404);

    activeAuthUser = USER_A;
    const badPrefs = await callJson(`/api/reminders/preferences?businessId=${BIZ_A}`, {
      method: "PUT",
      body: { advanceDays: 999 },
    });
    expect(badPrefs.status).toBe(400);
  });

  it("enforces membership on /api/ca-engine/tds-compliance and avoids hardcoded tenant defaults", async () => {
    inMemoryDocuments.push({
      document: { id: 9502, businessId: BIZ_A, originalName: "retainer.pdf", documentType: "invoice", status: "verified" },
      extraction: {
        documentId: 9502,
        businessId: BIZ_A,
        invoiceType: "purchase",
        vendorName: "Advisory Consulting Partners",
        taxableValueMinor: 6000000,
        totalMinor: 7080000,
      },
    });

    activeAuthUser = USER_B;
    const forbidden = await callJson(`/api/ca-engine/tds-compliance?businessId=${BIZ_A}`);
    expect(forbidden.status).toBe(403);

    activeAuthUser = USER_A;
    const ok = await callJson(`/api/ca-engine/tds-compliance?businessId=${BIZ_A}`);
    expect(ok.status).toBe(200);
    expect(typeof ok.payload.data.totalTdsDue).toBe("number");
    expect(Array.isArray(ok.payload.data.sections)).toBe(true);

    const badCopilot = await callJson(`/api/ca-engine/ask-copilot`, {
      method: "POST",
      body: { query: "", businessId: BIZ_A },
    });
    expect(badCopilot.status).toBe(400);

    const copilotFallback = askCaCopilotRag("general governance check", { name: "Beta Logistics LLP", gstin: "29AAACB2222B1Z6" });
    expect(copilotFallback.answer).toContain("Beta Logistics LLP");
    expect(copilotFallback.answer).not.toContain("27AABCP8821F1Z2");
  });

  it("blocks cross-tenant access to getGstFilingWorkbench", async () => {
    await expect(getGstFilingWorkbench(USER_B.id, BIZ_A)).rejects.toThrow(/access/i);
  });

  it("refuses changePassword bypass when account has no configured password hash", async () => {
    await upsertUser({
      id: 9003,
      openId: "oauth-only-user-9003",
      email: "oauthonly@example.com",
      name: "OAuth Only",
      role: "owner",
    });
    const passwordlessUser = await getUserByOpenId("oauth-only-user-9003");
    expect(passwordlessUser).toBeTruthy();

    await expect(
      changePassword(passwordlessUser, {
        currentPassword: "anything-at-all",
        newPassword: "NewStrongPassword!123",
        confirmPassword: "NewStrongPassword!123",
      })
    ).rejects.toThrow(/no password is configured/i);
  });

  it("prevents cross-tenant document fallback inside getLiveWorkspaceContext", async () => {
    inMemoryDocuments.push({
      document: { id: 9503, businessId: BIZ_A, originalName: "alpha-secret.pdf", documentType: "invoice", status: "verified" },
      extraction: {
        documentId: 9503,
        businessId: BIZ_A,
        invoiceType: "purchase",
        vendorName: "Alpha Secret Vendor",
        invoiceNumber: "ALPHA-999",
        totalMinor: 250000,
      },
    });

    await expect(getLiveWorkspaceContext(USER_B.id, BIZ_A)).rejects.toThrow(/access/i);

    const bizBContext = await getLiveWorkspaceContext(USER_B.id, BIZ_B);
    expect(bizBContext.workspace.name).toBe("Beta Logistics LLP");
    expect(bizBContext.invoices).toHaveLength(0);
  });

  it("normalizes nested { document, extraction } documents across businessWorkflows without fabricating ledger numbers", () => {
    inMemoryDocuments.push(
      {
        document: { id: 9504, businessId: BIZ_A, status: "verified" },
        extraction: {
          documentId: 9504,
          businessId: BIZ_A,
          invoiceType: "purchase",
          vendorName: "Apex Advisory & Audit LLP",
          gstin: "27AAACA9999A1Z1",
          invoiceNumber: "DUP-101",
          taxableValueMinor: 5000000,
          totalMinor: 5900000,
        },
      },
      {
        document: { id: 9505, businessId: BIZ_A, status: "verified" },
        extraction: {
          documentId: 9505,
          businessId: BIZ_A,
          invoiceType: "purchase",
          vendorName: "Apex Advisory & Audit LLP",
          gstin: "27AAACA9999A1Z1",
          invoiceNumber: "DUP-101",
          taxableValueMinor: 5000000,
          totalMinor: 5900000,
        },
      }
    );

    const biz = inMemoryBusinesses.find(b => b.id === BIZ_A);
    const cleanup = analyzeBooksCleanup(biz);
    expect(cleanup.findings.some(f => f.id === "clean_dup_9505")).toBe(true);

    const tdsWorkflow = analyzeTdsWorkflow(biz);
    expect(tdsWorkflow.evaluatedTransactions.length).toBeGreaterThanOrEqual(2);

    const emptyRecon = reconcilePartyLedgers(biz, "Nonexistent Supplier Pvt Ltd");
    expect(emptyRecon.pravaBooksTotal).toBe(0);
    expect(emptyRecon.partyStatementTotal).toBe(0);
    expect(emptyRecon.netVariance).toBe(0);
  });

  it("tracks failed login attempts per client IP and resets on clear or expiry", async () => {
    const tracker = createAttemptTracker({ maxAttempts: 2, windowMs: 40, maxEntries: 2 });
    const req1 = { ip: "198.51.100.1" };
    const req2 = { ip: "198.51.100.2" };
    const req3 = { ip: "198.51.100.3" };

    expect(tracker.canAttempt(req1)).toBe(true);
    tracker.recordFailure(req1);
    expect(tracker.canAttempt(req1)).toBe(true);
    tracker.recordFailure(req1);
    expect(tracker.canAttempt(req1)).toBe(false);

    tracker.clear(req1);
    expect(tracker.canAttempt(req1)).toBe(true);

    tracker.recordFailure(req2);
    tracker.recordFailure(req2);
    expect(tracker.canAttempt(req2)).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 55));
    // Recording a new client after expiry prunes expired entries safely
    tracker.recordFailure(req3);
    expect(tracker.canAttempt(req2)).toBe(true);
  });
});
