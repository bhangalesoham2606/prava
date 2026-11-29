import { afterAll, describe, expect, it } from "vitest";
import {
  adminBusinessQuerySchema,
  adminUserQuerySchema,
  listAdminBusinesses,
  createAdminBusiness,
  createAdminUser,
  createAdminUserSchema,
  deleteAdminUser,
  getAdminBusinessDetail,
  getAdminDashboard,
  getAdminUserDetail,
  listAdminUsers,
  listCaDirectory,
  recordCaVerification,
  setAdminUserStatus,
  updateAdminUserSchema,
} from "./adminManagement.js";
import { assignCaToBusiness } from "./caManagement.js";
import {
  createCaClientRequest,
  getCaClientWorkspace,
  getCaDashboard,
} from "./caPortal.js";
import { SEED_CA_EMAIL } from "./caAuth.js";

const SUFFIX = `${Date.now()}`;
const createdUserIds = [];

async function seedAdminId() {
  const admins = await listAdminUsers({ role: "admin", limit: 100 });
  const admin = admins.items.find(item => item.email === "omambole2007@gmail.com") ?? admins.items[0];
  if (!admin) throw new Error("The seeded administrator account is missing.");
  return admin.id;
}

describe("admin governance schemas", () => {
  it("bounds paginated query input and rejects unsupported roles", () => {
    expect(adminUserQuerySchema.parse({}).limit).toBe(25);
    expect(adminUserQuerySchema.safeParse({ limit: 500 }).success).toBe(false);
    expect(adminUserQuerySchema.safeParse({ role: "owner" }).success).toBe(false);
    expect(adminBusinessQuerySchema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(adminBusinessQuerySchema.safeParse({ caId: 7, limit: 10, offset: 20 }).success).toBe(true);
  });

  it("requires a strong initial password and an ICAI number for CA accounts", () => {
    const base = { name: "Governance Test", email: `gov.${SUFFIX}@prava.internal`, role: "ca", password: "StrongPassword123!" };
    expect(createAdminUserSchema.safeParse(base).success).toBe(false);
    expect(createAdminUserSchema.safeParse({ ...base, membershipNumber: "ICAI #770011" }).success).toBe(true);
    expect(createAdminUserSchema.safeParse({ ...base, membershipNumber: "ICAI #770011", password: "short" }).success).toBe(false);
  });

  it("cannot promote an account to professional CA or an unknown role through user updates", () => {
    expect(updateAdminUserSchema.safeParse({ role: "ca" }).success).toBe(false);
    expect(updateAdminUserSchema.safeParse({ role: "superadmin" }).success).toBe(false);
    expect(updateAdminUserSchema.safeParse({ role: "admin" }).success).toBe(true);
    expect(updateAdminUserSchema.safeParse({}).success).toBe(false);
  });
});

describe("last active administrator protection", () => {
  it("refuses to suspend or delete the only remaining active administrator", async () => {
    const adminId = await seedAdminId();
    const suffix = `${SUFFIX}-lastadmin`;
    const second = await createAdminUser(adminId, {
      name: "Second Administrator",
      email: `second.admin.${suffix}@prava.internal`,
      role: "admin",
      password: "SecondAdminPassword123!",
    });
    createdUserIds.push(second.userId);

    try {
      // Make the fresh administrator the only active one.
      await setAdminUserStatus(second.userId, adminId, { status: "suspended", reason: "governance test" });

      await expect(
        setAdminUserStatus(adminId, second.userId, { status: "suspended", reason: "must be refused" }),
      ).rejects.toThrow(/last active/i);

      await expect(deleteAdminUser(adminId, second.userId)).rejects.toThrow(/last active/i);
    } finally {
      await setAdminUserStatus(second.userId, adminId, { status: "active", reason: "restore" });
    }

    const admins = await listAdminUsers({ role: "admin", limit: 100 });
    expect(admins.items.some(item => Number(item.id) === Number(adminId) && item.accountStatus === "active")).toBe(true);
  });
});

describe("user lifecycle", () => {
  it("creates a business user, blocks duplicate email and provisions without exposing credentials", async () => {
    const adminId = await seedAdminId();
    const email = `lifecycle.${SUFFIX}@prava.internal`;
    const created = await createAdminUser(adminId, {
      name: "Lifecycle User",
      email,
      role: "user",
      password: "LifecyclePassword123!",
    });
    createdUserIds.push(created.userId);
    expect(created.userId).toBeGreaterThan(0);
    expect(JSON.stringify(created)).not.toMatch(/LifecyclePassword123!/);

    await expect(createAdminUser(adminId, {
      name: "Duplicate",
      email,
      role: "user",
      password: "LifecyclePassword123!",
    })).rejects.toThrow(/already uses this email/i);

    const detail = await getAdminUserDetail(created.userId);
    expect(detail.user.email).toBe(email);
    expect(detail.user.accountStatus).toBe("active");
    expect(detail.caProfile).toBeNull();
    expect(Array.isArray(detail.memberships)).toBe(true);
  });

  it("suspends and reactivates an account and records both audit events", async () => {
    const adminId = await seedAdminId();
    const created = await createAdminUser(adminId, {
      name: "Suspendable User",
      email: `suspendable.${SUFFIX}@prava.internal`,
      role: "user",
      password: "SuspendablePassword123!",
    });
    createdUserIds.push(created.userId);

    await setAdminUserStatus(adminId, created.userId, { status: "suspended", reason: "compliance review" });
    let detail = await getAdminUserDetail(created.userId);
    expect(detail.user.accountStatus).toBe("suspended");
    expect(detail.audit.some(entry => entry.event.action === "USER_SUSPENDED")).toBe(true);

    await setAdminUserStatus(adminId, created.userId, { status: "active", reason: "review cleared" });
    detail = await getAdminUserDetail(created.userId);
    expect(detail.user.accountStatus).toBe("active");
    expect(detail.audit.some(entry => entry.event.action === "USER_REACTIVATED")).toBe(true);
  });
});

describe("business governance", () => {
  it("rejects a business owned by a suspended account", async () => {
    const adminId = await seedAdminId();
    const owner = await createAdminUser(adminId, {
      name: "Suspended Owner",
      email: `suspended.owner.${SUFFIX}@prava.internal`,
      role: "user",
      password: "SuspendedOwnerPassword123!",
    });
    createdUserIds.push(owner.userId);
    await setAdminUserStatus(adminId, owner.userId, { status: "suspended", reason: "test" });

    await expect(createAdminBusiness(adminId, {
      name: "Blocked Workspace",
      businessType: "Private Limited Company",
      industry: "Technology",
      email: `blocked.${SUFFIX}@prava.internal`,
      ownerUserId: owner.userId,
    })).rejects.toThrow(/suspended/i);
  });

  it("creates a workspace with owner membership and audits the creation", async () => {
    const adminId = await seedAdminId();
    const owner = await createAdminUser(adminId, {
      name: "Workspace Owner",
      email: `workspace.owner.${SUFFIX}@prava.internal`,
      role: "user",
      password: "WorkspaceOwnerPassword123!",
    });
    createdUserIds.push(owner.userId);

    const created = await createAdminBusiness(adminId, {
      name: `Governance Traders ${SUFFIX}`,
      legalName: `Governance Traders Private Limited ${SUFFIX}`,
      businessType: "Private Limited Company",
      industry: "Wholesale Trade",
      email: `business.${SUFFIX}@prava.internal`,
      gstStatus: "registered",
      gstin: "27AABCP8821F1Z2",
      pan: "AABCP8821F",
      ownerUserId: owner.userId,
    });

    const detail = await getAdminBusinessDetail(created.businessId);
    expect(detail.business.name).toBe(`Governance Traders ${SUFFIX}`);
    expect(detail.owner?.id).toBe(owner.userId);
    expect(detail.members.some(member => Number(member.id) === Number(owner.userId) && member.role === "owner")).toBe(true);
    expect(detail.recentAudit.some(entry => entry.event.action === "BUSINESS_CREATED")).toBe(true);
  });
});

describe("CA professional onboarding and assignment isolation", () => {
  it("provisions a CA pending verification and records manual verification", async () => {
    const adminId = await seedAdminId();
    const email = `governance.ca.${SUFFIX}@prava.internal`;
    const created = await createAdminUser(adminId, {
      name: "CA Governance Test",
      email,
      role: "ca",
      password: "GovernanceCaPassword123!",
      membershipNumber: `ICAI #${SUFFIX.slice(-6)}`,
      firmName: "Governance & Associates",
    });
    createdUserIds.push(created.userId);
    expect(created.verificationStatus).toBe("pending");

    let directory = await listCaDirectory();
    let profile = directory.find(row => Number(row.userId) === Number(created.userId));
    expect(profile).toBeTruthy();
    expect(profile.verified).toBe(false);
    expect(profile.verifiedAt).toBeNull();

    await recordCaVerification(adminId, {
      caUserId: created.userId,
      verified: true,
      note: "Certificate of practice inspected manually.",
    });

    directory = await listCaDirectory();
    profile = directory.find(row => Number(row.userId) === Number(created.userId));
    expect(profile.verified).toBe(true);
    expect(profile.verifiedAt).toBeTruthy();
    expect(profile.verificationNote).toMatch(/certificate of practice/i);

    await recordCaVerification(adminId, { caUserId: created.userId, verified: false, note: "withdrawn in test" });
    directory = await listCaDirectory();
    profile = directory.find(row => Number(row.userId) === Number(created.userId));
    expect(profile.verified).toBe(false);
    expect(profile.verifiedAt).toBeNull();
  });

  it("refuses to assign a CA to a business that does not exist", async () => {
    const adminId = await seedAdminId();
    const directory = await listCaDirectory();
    const ca = directory.find(row => row.email === SEED_CA_EMAIL) ?? directory[0];
    await expect(assignCaToBusiness(adminId, {
      caUserId: ca.userId,
      businessId: 987654,
      notes: "invalid assignment",
    })).rejects.toThrow(/not found/i);
  });

  it("blocks the CA portal from any unassigned business and returns real dashboard aggregates", async () => {
    const directory = await listCaDirectory();
    const ca = directory.find(row => row.email === SEED_CA_EMAIL) ?? directory[0];
    const assignedIds = new Set((ca.assignedBusinesses ?? []).map(row => Number(row.businessId)));
    const allBusinesses = await listAdminBusinesses({ limit: 100 });
    const unassigned = allBusinesses.items.find(biz => !assignedIds.has(Number(biz.id)));
    expect(unassigned, "a real unassigned workspace is required for this test").toBeTruthy();

    await expect(getCaClientWorkspace(ca.userId, unassigned.id)).rejects.toThrow(/not assigned/i);
    await expect(createCaClientRequest(ca.userId, {
      businessId: unassigned.id,
      title: "Unassigned workspace request",
      description: "This request must never be recorded against an unassigned business.",
    })).rejects.toThrow(/not assigned/i);

    const dashboard = await getCaDashboard(ca.userId);
    expect(typeof dashboard.assignedBusinesses).toBe("number");
    expect(typeof dashboard.pendingReviews).toBe("number");
    expect(typeof dashboard.completedReviews).toBe("number");
    expect(typeof dashboard.tasksRequiringAttention).toBe("number");
    expect(Array.isArray(dashboard.upcomingDeadlines)).toBe(true);
    expect(Array.isArray(dashboard.recentlyReviewed)).toBe(true);
    expect(dashboard.workload).toEqual(expect.objectContaining({
      pending: expect.any(Number),
      inProgress: expect.any(Number),
      awaitingClientInformation: expect.any(Number),
      completed: expect.any(Number),
    }));
    expect(dashboard.verification).toHaveProperty("verified");
  });
});

describe("administration dashboard", () => {
  it("returns database-derived metrics and recent records", async () => {
    const dashboard = await getAdminDashboard();
    expect(typeof dashboard.metrics.totalUsers).toBe("number");
    expect(typeof dashboard.metrics.totalAdmins).toBe("number");
    expect(typeof dashboard.metrics.totalBusinesses).toBe("number");
    expect(typeof dashboard.metrics.pendingCaVerification).toBe("number");
    expect(dashboard.metrics.totalUsers).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(dashboard.recentUsers)).toBe(true);
    expect(Array.isArray(dashboard.recentBusinesses)).toBe(true);
    expect(Array.isArray(dashboard.recentActions)).toBe(true);
    expect(Array.isArray(dashboard.pendingVerificationCas)).toBe(true);
  });
});

afterAll(async () => {
  // Remove the accounts created by this suite where nothing references them, so
  // repeated local runs do not accumulate administrative fixtures.
  const adminId = await seedAdminId().catch(() => null);
  if (!adminId) return;
  for (const userId of createdUserIds) {
    try {
      await deleteAdminUser(adminId, userId);
    } catch {
      // Accounts with financial records are intentionally retained (soft-delete policy).
    }
  }
});
