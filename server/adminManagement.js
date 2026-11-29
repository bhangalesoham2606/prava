import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { HttpError } from "../shared/_core/errors.js";
import {
  adminAuditEvents,
  businesses,
  businessMembers,
  caAssignments,
  caAuditObservations,
  caCredentials,
  caProfiles,
  documents,
  operationalTasks,
  users,
} from "../drizzle/schema.js";
import {
  getDb,
  inMemoryBusinessMembers,
  inMemoryBusinesses,
  inMemoryUsers,
} from "./db.js";
import { hashCaPassword, inMemoryCaCredentials, inMemoryCaProfiles } from "./caAuth.js";
import {
  inMemoryCaAssignments,
  inMemoryCaObservations,
} from "./caManagement.js";
import { inMemoryAdminAuditEvents } from "./services/adminPlatformService.js";

const scryptAsync = promisify(scrypt);

// -------------------------------------------------------------
// VALIDATION
// -------------------------------------------------------------

const panPattern = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const gstinPattern = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const optionalPan = z
  .string()
  .trim()
  .toUpperCase()
  .max(16)
  .refine(value => value === "" || panPattern.test(value), "Enter a valid PAN (e.g. AABCP8821F).")
  .optional();

const optionalGstin = z
  .string()
  .trim()
  .toUpperCase()
  .max(32)
  .refine(value => value === "" || gstinPattern.test(value), "Enter a valid 15-character GSTIN.")
  .optional();

export const adminUserQuerySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  role: z.enum(["all", "user", "ca", "admin"]).optional().default("all"),
  status: z.enum(["all", "active", "suspended"]).optional().default("all"),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export const createAdminUserSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    email: z.string().trim().toLowerCase().email(),
    phone: z.string().trim().max(32).optional(),
    role: z.enum(["user", "ca", "admin"]).default("user"),
    password: z.string().min(10).max(256),
    note: z.string().trim().max(500).optional(),
    businessId: z.number().int().positive().optional(),
    membershipRole: z.enum(["admin", "member", "viewer"]).default("member"),
    membershipNumber: z.string().trim().min(3).max(64).optional(),
    firmName: z.string().trim().max(160).optional(),
    specialization: z.string().trim().max(200).optional(),
    bio: z.string().max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.role === "ca" && !value.membershipNumber) {
      ctx.addIssue({
        code: "custom",
        path: ["membershipNumber"],
        message: "An ICAI membership number is required for a Chartered Accountant account.",
      });
    }
  });

export const updateAdminUserSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    email: z.string().trim().toLowerCase().email().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    role: z.enum(["user", "admin"]).optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine(value => Object.keys(value).length > 0, "Provide at least one field to update.");

export const adminUserStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
  reason: z.string().trim().max(500).optional().default(""),
});

export const adminBusinessQuerySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  status: z.enum(["all", "active", "suspended", "deactivated"]).optional().default("all"),
  caId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  offset: z.coerce.number().int().min(0).optional().default(0),
});

export const createAdminBusinessSchema = z.object({
  name: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200).optional(),
  businessType: z.string().trim().min(2).max(96),
  industry: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(32).optional(),
  gstStatus: z.enum(["registered", "not_registered", "pending"]).default("not_registered"),
  gstin: optionalGstin,
  pan: optionalPan,
  addressLine1: z.string().trim().max(200).optional(),
  city: z.string().trim().max(96).optional(),
  state: z.string().trim().max(96).optional(),
  postalCode: z.string().trim().max(24).optional(),
  country: z.string().trim().length(2).default("IN"),
  currency: z.string().trim().length(3).default("INR"),
  financialYear: z.string().trim().max(32).default("2025-26"),
  taxSystem: z.string().trim().max(64).default("GST & Indian Direct Tax"),
  ownerUserId: z.number().int().positive(),
});

export const updateAdminBusinessSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    legalName: z.string().trim().max(200).nullable().optional(),
    businessType: z.string().trim().min(2).max(96).optional(),
    industry: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().toLowerCase().email().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    gstStatus: z.enum(["registered", "not_registered", "pending"]).optional(),
    gstin: optionalGstin,
    pan: optionalPan,
    addressLine1: z.string().trim().max(200).nullable().optional(),
    city: z.string().trim().max(96).nullable().optional(),
    state: z.string().trim().max(96).nullable().optional(),
    postalCode: z.string().trim().max(24).nullable().optional(),
    country: z.string().trim().length(2).optional(),
    currency: z.string().trim().length(3).optional(),
    financialYear: z.string().trim().max(32).optional(),
    ownerUserId: z.number().int().positive().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine(value => Object.keys(value).length > 0, "Provide at least one field to update.");

export const adminBusinessStatusSchema = z.object({
  status: z.enum(["active", "suspended", "deactivated"]),
  reason: z.string().trim().max(500).optional().default(""),
});

export const verifyCaSchema = z.object({
  caUserId: z.number().int().positive(),
  verified: z.boolean(),
  note: z.string().trim().max(500).optional().default(""),
});

export const updateCaProfessionalSchema = z
  .object({
    caUserId: z.number().int().positive(),
    fullName: z.string().trim().min(2).max(160).optional(),
    email: z.string().trim().toLowerCase().email().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    membershipNumber: z.string().trim().min(3).max(64).optional(),
    firmName: z.string().trim().max(160).nullable().optional(),
    specialization: z.string().trim().max(200).optional(),
    bio: z.string().max(1000).nullable().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine(value => Object.keys(value).length > 1, "Provide at least one professional field to update.");

// -------------------------------------------------------------
// HELPERS
// -------------------------------------------------------------

function normalizeRole(role) {
  return role === "admin" || role === "ca" ? role : "user";
}

function nextMemoryId(rows) {
  return rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
}

function memoryUserByEmail(email) {
  if (!email) return null;
  return Array.from(inMemoryUsers.values()).find(
    user => user.email && user.email.toLowerCase() === String(email).toLowerCase(),
  ) ?? null;
}

function memoryUserById(userId) {
  return Array.from(inMemoryUsers.values()).find(user => Number(user.id) === Number(userId)) ?? null;
}

function memoryBusinessById(businessId) {
  return inMemoryBusinesses.find(biz => Number(biz.id) === Number(businessId)) ?? null;
}

function memoryMembershipsForUser(userId) {
  const seen = new Set();
  const rows = [];
  for (const biz of inMemoryBusinesses) {
    if (Number(biz.ownerUserId) === Number(userId)) {
      seen.add(Number(biz.id));
      rows.push({ businessId: biz.id, businessName: biz.name, role: "owner" });
    }
  }
  for (const member of inMemoryBusinessMembers) {
    if (Number(member.userId) !== Number(userId)) continue;
    if (seen.has(Number(member.businessId))) continue;
    const biz = memoryBusinessById(member.businessId);
    if (!biz) continue;
    rows.push({ businessId: biz.id, businessName: biz.name, role: member.role });
  }
  return rows;
}

function memoryBusinessCountForUser(userId) {
  return memoryMembershipsForUser(userId).length;
}

function memoryAssignmentsForBusiness(businessId) {
  return inMemoryCaAssignments.filter(
    assignment => Number(assignment.businessId) === Number(businessId) && assignment.status === "active",
  );
}

function memoryApprovalReviewsForCa(caUserId) {
  return inMemoryCaObservations.filter(observation => Number(observation.caUserId) === Number(caUserId));
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name ?? null,
    email: user.email ?? null,
    phone: user.phone ?? null,
    role: normalizeRole(user.role),
    accountStatus: user.accountStatus === "suspended" ? "suspended" : "active",
    loginMethod: user.loginMethod ?? null,
    createdAt: user.createdAt ?? null,
    lastSignedIn: user.lastSignedIn ?? null,
  };
}

async function recordAudit(actorUserId, action, entityType, entityId, metadata) {
  const entry = {
    actorUserId,
    action,
    entityType,
    entityId: entityId === null || entityId === undefined ? null : String(entityId),
    metadata: metadata ? JSON.stringify(metadata) : null,
    createdAt: new Date(),
  };
  const db = await getDb();
  if (db) {
    await db.insert(adminAuditEvents).values(entry);
    return;
  }
  const actor = memoryUserById(actorUserId);
  inMemoryAdminAuditEvents.unshift({
    event: { ...entry, id: inMemoryAdminAuditEvents.length + 1 },
    actorName: actor?.name ?? "Administrator",
    actorEmail: actor?.email ?? null,
  });
}

async function assertEmailAvailable(db, email, excludeUserId = null) {
  if (!email) return;
  if (!db) {
    const existing = memoryUserByEmail(email);
    if (existing && Number(existing.id) !== Number(excludeUserId)) {
      throw new HttpError(409, "Another account already uses this email address.");
    }
    return;
  }
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(2);
  const conflict = existing.find(row => Number(row.id) !== Number(excludeUserId));
  if (conflict) throw new HttpError(409, "Another account already uses this email address.");
}

async function assertNotLastActiveAdmin(db, targetUserId, message) {
  if (!db) {
    const remaining = Array.from(inMemoryUsers.values()).filter(
      user => normalizeRole(user.role) === "admin"
        && Number(user.id) !== Number(targetUserId)
        && user.accountStatus !== "suspended",
    );
    if (remaining.length === 0) throw new HttpError(400, message);
    return;
  }
  const rows = await db
    .select({ count: sql`count(*)` })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.accountStatus, "active")));
  const total = Number(rows[0]?.count || 0);
  const target = await db.select({ role: users.role, status: users.accountStatus })
    .from(users).where(eq(users.id, targetUserId)).limit(1);
  const isActiveAdmin = target[0]?.role === "admin" && target[0]?.status === "active";
  if (isActiveAdmin && total <= 1) throw new HttpError(400, message);
}

// -------------------------------------------------------------
// USER MANAGEMENT
// -------------------------------------------------------------

export async function listAdminUsers(input = {}) {
  const { search, role, status, limit, offset } = adminUserQuerySchema.parse(input);
  const db = await getDb();

  if (!db) {
    let rows = Array.from(inMemoryUsers.values()).map(user => {
      const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(user.id)) ?? null;
      return {
        ...publicUser(user),
        businessCount: memoryBusinessCountForUser(user.id),
        caStatus: profile?.status ?? null,
        caVerified: Boolean(profile?.verifiedAt),
        membershipNumber: profile?.membershipNumber ?? null,
      };
    });

    const counts = {
      all: rows.length,
      user: rows.filter(row => row.role === "user").length,
      ca: rows.filter(row => row.role === "ca").length,
      admin: rows.filter(row => row.role === "admin").length,
      suspended: rows.filter(row => row.accountStatus === "suspended").length,
    };

    if (role !== "all") rows = rows.filter(row => row.role === role);
    if (status !== "all") rows = rows.filter(row => row.accountStatus === status);
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(row =>
        (row.name ?? "").toLowerCase().includes(q)
        || (row.email ?? "").toLowerCase().includes(q)
        || (row.phone ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
    const total = rows.length;
    return { items: rows.slice(offset, offset + limit), total, limit, offset, counts };
  }

  const conditions = [];
  if (role !== "all") conditions.push(eq(users.role, role));
  if (status !== "all") conditions.push(eq(users.accountStatus, status));
  if (search) {
    const q = `%${search}%`;
    conditions.push(or(like(users.name, q), like(users.email, q), like(users.phone, q)));
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: users.role,
      accountStatus: users.accountStatus,
      loginMethod: users.loginMethod,
      createdAt: users.createdAt,
      lastSignedIn: users.lastSignedIn,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(limit)
    .offset(offset);

  const [totalRow] = await db.select({ count: sql`count(*)` }).from(users).where(where);
  const [countsRow] = await db
    .select({
      all: sql`count(*)`,
      user: sql`sum(case when role = 'user' then 1 else 0 end)`,
      ca: sql`sum(case when role = 'ca' then 1 else 0 end)`,
      admin: sql`sum(case when role = 'admin' then 1 else 0 end)`,
      suspended: sql`sum(case when accountStatus = 'suspended' then 1 else 0 end)`,
    })
    .from(users);

  const ids = rows.map(row => row.id);
  let membershipCounts = [];
  let profiles = [];
  if (ids.length > 0) {
    membershipCounts = await db
      .select({ userId: businessMembers.userId, count: sql`count(*)` })
      .from(businessMembers)
      .where(inArray(businessMembers.userId, ids))
      .groupBy(businessMembers.userId);
    profiles = await db
      .select({
        userId: caProfiles.userId,
        status: caProfiles.status,
        membershipNumber: caProfiles.membershipNumber,
        verifiedAt: caProfiles.verifiedAt,
      })
      .from(caProfiles)
      .where(inArray(caProfiles.userId, ids));
  }
  const membershipMap = new Map(membershipCounts.map(row => [Number(row.userId), Number(row.count)]));
  const profileMap = new Map(profiles.map(row => [Number(row.userId), row]));

  return {
    items: rows.map(row => {
      const profile = profileMap.get(Number(row.id));
      return {
        ...publicUser(row),
        businessCount: membershipMap.get(Number(row.id)) ?? 0,
        caStatus: profile?.status ?? null,
        caVerified: Boolean(profile?.verifiedAt),
        membershipNumber: profile?.membershipNumber ?? null,
      };
    }),
    total: Number(totalRow?.count || 0),
    limit,
    offset,
    counts: {
      all: Number(countsRow?.all || 0),
      user: Number(countsRow?.user || 0),
      ca: Number(countsRow?.ca || 0),
      admin: Number(countsRow?.admin || 0),
      suspended: Number(countsRow?.suspended || 0),
    },
  };
}

export async function getAdminUserDetail(userId) {
  const db = await getDb();

  if (!db) {
    const user = memoryUserById(userId);
    if (!user) throw new HttpError(404, "The requested user account was not found.");
    const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(user.id)) ?? null;
    const audit = inMemoryAdminAuditEvents
      .filter(entry => Number(entry.event.actorUserId) === Number(user.id)
        || (entry.event.entityType === "user" && String(entry.event.entityId) === String(user.id)))
      .slice(0, 10);
    return {
      user: publicUser(user),
      memberships: memoryMembershipsForUser(user.id),
      caProfile: profile
        ? {
            userId: profile.userId,
            status: profile.status,
            membershipNumber: profile.membershipNumber,
            firmName: profile.firmName,
            specialization: profile.specialization,
            verifiedAt: profile.verifiedAt ?? null,
            verificationNote: profile.verificationNote ?? null,
            assignedBusinessIds: inMemoryCaAssignments
              .filter(a => Number(a.caUserId) === Number(profile.userId) && a.status === "active")
              .map(a => a.businessId),
          }
        : null,
      audit,
    };
  }

  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: users.role,
      accountStatus: users.accountStatus,
      loginMethod: users.loginMethod,
      createdAt: users.createdAt,
      lastSignedIn: users.lastSignedIn,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!rows[0]) throw new HttpError(404, "The requested user account was not found.");

  const memberships = await db
    .select({
      businessId: businesses.id,
      businessName: businesses.name,
      role: businessMembers.role,
    })
    .from(businessMembers)
    .innerJoin(businesses, eq(businessMembers.businessId, businesses.id))
    .where(eq(businessMembers.userId, userId));

  const owned = await db
    .select({ businessId: businesses.id, businessName: businesses.name })
    .from(businesses)
    .where(eq(businesses.ownerUserId, userId));

  const profileRows = await db
    .select({
      userId: caProfiles.userId,
      status: caProfiles.status,
      membershipNumber: caProfiles.membershipNumber,
      firmName: caProfiles.firmName,
      specialization: caProfiles.specialization,
      bio: caProfiles.bio,
      verifiedAt: caProfiles.verifiedAt,
      verifiedByUserId: caProfiles.verifiedByUserId,
      verificationNote: caProfiles.verificationNote,
    })
    .from(caProfiles)
    .where(eq(caProfiles.userId, userId))
    .limit(1);

  const audit = await db
    .select({
      event: adminAuditEvents,
      actorName: users.name,
      actorEmail: users.email,
    })
    .from(adminAuditEvents)
    .leftJoin(users, eq(adminAuditEvents.actorUserId, users.id))
    .where(or(
      eq(adminAuditEvents.actorUserId, userId),
      and(eq(adminAuditEvents.entityType, "user"), eq(adminAuditEvents.entityId, String(userId))),
    ))
    .orderBy(desc(adminAuditEvents.createdAt))
    .limit(10);

  const profile = profileRows[0] ?? null;
  let assignedBusinessIds = [];
  if (profile) {
    const assignments = await db
      .select({ businessId: caAssignments.businessId })
      .from(caAssignments)
      .where(and(eq(caAssignments.caUserId, userId), eq(caAssignments.status, "active")));
    assignedBusinessIds = assignments.map(row => row.businessId);
  }

  return {
    user: publicUser(rows[0]),
    memberships: memberships.length ? memberships : owned.map(row => ({ ...row, role: "owner" })),
    caProfile: profile ? { ...profile, assignedBusinessIds } : null,
    audit,
  };
}

export async function createAdminUser(actorUserId, input) {
  const parsed = createAdminUserSchema.parse(input);
  const db = await getDb();
  await assertEmailAvailable(db, parsed.email);

  if (parsed.role === "ca") {
    const existing = db
      ? (await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, parsed.email)).limit(1))[0]
      : memoryUserByEmail(parsed.email);
    if (existing) {
      throw new HttpError(409, "An account with this email already exists. Use CA management to grant professional access.");
    }
    // CA provisioning has a single implementation so credentials, profile and
    // audit records are always consistent.
    const { grantCaAccess } = await import("./caManagement.js");
    const result = await grantCaAccess(actorUserId, {
      fullName: parsed.name,
      email: parsed.email,
      phone: parsed.phone,
      membershipNumber: parsed.membershipNumber,
      firmName: parsed.firmName,
      specialization: parsed.specialization ?? "GST & Corporate Audit",
      initialPassword: parsed.password,
      bio: parsed.bio,
      assignedBusinessIds: [],
    });
    return {
      userId: result.userId,
      email: result.email,
      role: "ca",
      verificationStatus: "pending",
      message: "CA account created. Record manual professional verification before the CA can sign in.",
    };
  }

  const credentials = await (async () => {
    const salt = randomBytes(16).toString("hex");
    const hash = await hashCaPassword(parsed.password, salt);
    return { passwordHash: hash, passwordSalt: salt };
  })();

  if (!db) {
    const userId = nextMemoryId(Array.from(inMemoryUsers.values()));
    const openId = `admin-provisioned-${randomBytes(6).toString("hex")}`;
    const user = {
      id: userId,
      openId,
      name: parsed.name,
      email: parsed.email,
      phone: parsed.phone ?? null,
      passwordHash: credentials.passwordHash,
      passwordSalt: credentials.passwordSalt,
      loginMethod: "admin_provisioned",
      role: parsed.role,
      accountStatus: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    };
    inMemoryUsers.set(openId, user);
    if (parsed.businessId) {
      const biz = memoryBusinessById(parsed.businessId);
      if (!biz) throw new HttpError(404, "The selected business workspace was not found.");
      inMemoryBusinessMembers.push({
        id: nextMemoryId(inMemoryBusinessMembers),
        businessId: parsed.businessId,
        userId,
        role: parsed.membershipRole,
        createdAt: new Date(),
      });
    }
    await recordAudit(actorUserId, "USER_CREATED", "user", userId, {
      role: parsed.role,
      email: parsed.email,
      businessId: parsed.businessId ?? null,
      note: parsed.note,
    });
    return { userId, email: parsed.email, role: parsed.role, initialPasswordSet: true };
  }

  const userId = await db.transaction(async tx => {
    if (parsed.businessId) {
      const biz = await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.id, parsed.businessId)).limit(1);
      if (!biz[0]) throw new HttpError(404, "The selected business workspace was not found.");
    }
    const inserted = await tx.insert(users).values({
      openId: `admin-provisioned-${randomBytes(8).toString("hex")}`,
      name: parsed.name,
      email: parsed.email,
      phone: parsed.phone,
      passwordHash: credentials.passwordHash,
      passwordSalt: credentials.passwordSalt,
      loginMethod: "admin_provisioned",
      role: parsed.role,
      accountStatus: "active",
    }).$returningId();
    const newUserId = inserted[0]?.id;
    if (!newUserId) throw new HttpError(500, "The user account could not be created.");
    if (parsed.businessId) {
      await tx.insert(businessMembers).values({
        businessId: parsed.businessId,
        userId: newUserId,
        role: parsed.membershipRole,
      });
    }
    return newUserId;
  });

  await recordAudit(actorUserId, "USER_CREATED", "user", userId, {
    role: parsed.role,
    email: parsed.email,
    businessId: parsed.businessId ?? null,
    note: parsed.note,
  });

  return { userId, email: parsed.email, role: parsed.role, initialPasswordSet: true };
}

export async function updateAdminUser(actorUserId, targetUserId, input) {
  const parsed = updateAdminUserSchema.parse(input);
  const db = await getDb();
  const note = parsed.note;
  delete parsed.note;

  const target = db
    ? (await db.select().from(users).where(eq(users.id, targetUserId)).limit(1))[0]
    : memoryUserById(targetUserId);
  if (!target) throw new HttpError(404, "The requested user account was not found.");

  if (parsed.email) await assertEmailAvailable(db, parsed.email, targetUserId);

  const currentRole = normalizeRole(target.role);
  if (parsed.role && parsed.role !== currentRole) {
    if (Number(targetUserId) === Number(actorUserId)) {
      throw new HttpError(400, "You cannot change your own platform role.");
    }
    if (currentRole === "ca" || parsed.role === "ca") {
      throw new HttpError(400, "CA professional access is managed from CA Management, not by changing a user role.");
    }
    if (currentRole === "admin") {
      await assertNotLastActiveAdmin(db, targetUserId, "The last active platform administrator cannot lose administrator access.");
    }
  }

  const changes = { ...parsed };

  if (!db) {
    if (parsed.name !== undefined) target.name = parsed.name;
    if (parsed.email !== undefined) target.email = parsed.email;
    if (parsed.phone !== undefined) target.phone = parsed.phone;
    if (parsed.role !== undefined) target.role = parsed.role;
    target.updatedAt = new Date();
    const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(targetUserId));
    if (profile) {
      if (parsed.name !== undefined) profile.fullName = parsed.name;
      if (parsed.email !== undefined) profile.email = parsed.email;
      if (parsed.phone !== undefined) profile.phone = parsed.phone;
      profile.updatedAt = new Date();
    }
    await recordAudit(actorUserId, "USER_UPDATED", "user", targetUserId, { changes, note });
    return { success: true, user: publicUser(target) };
  }

  await db.transaction(async tx => {
    const patch = { ...parsed };
    if (Object.keys(patch).length > 0) {
      await tx.update(users).set({ ...patch, updatedAt: new Date() }).where(eq(users.id, targetUserId));
    }
    const profilePatch = {};
    if (parsed.name !== undefined) profilePatch.fullName = parsed.name;
    if (parsed.email !== undefined) profilePatch.email = parsed.email;
    if (parsed.phone !== undefined) profilePatch.phone = parsed.phone;
    if (Object.keys(profilePatch).length > 0) {
      await tx.update(caProfiles).set(profilePatch).where(eq(caProfiles.userId, targetUserId));
    }
  });

  await recordAudit(actorUserId, "USER_UPDATED", "user", targetUserId, { changes, note });
  return { success: true };
}

export async function setAdminUserStatus(actorUserId, targetUserId, input) {
  const parsed = adminUserStatusSchema.parse(input);
  const db = await getDb();

  if (Number(actorUserId) === Number(targetUserId) && parsed.status === "suspended") {
    throw new HttpError(400, "You cannot suspend your own administrator account.");
  }

  const target = db
    ? (await db.select().from(users).where(eq(users.id, targetUserId)).limit(1))[0]
    : memoryUserById(targetUserId);
  if (!target) throw new HttpError(404, "The requested user account was not found.");

  if (parsed.status === "suspended" && normalizeRole(target.role) === "admin") {
    await assertNotLastActiveAdmin(db, targetUserId, "The last active platform administrator cannot be suspended.");
  }

  if (!db) {
    target.accountStatus = parsed.status;
    target.updatedAt = new Date();
    await recordAudit(
      actorUserId,
      parsed.status === "suspended" ? "USER_SUSPENDED" : "USER_REACTIVATED",
      "user",
      targetUserId,
      { reason: parsed.reason, role: normalizeRole(target.role) },
    );
    return { success: true, status: parsed.status };
  }

  await db.update(users).set({ accountStatus: parsed.status, updatedAt: new Date() }).where(eq(users.id, targetUserId));
  await recordAudit(
    actorUserId,
    parsed.status === "suspended" ? "USER_SUSPENDED" : "USER_REACTIVATED",
    "user",
    targetUserId,
    { reason: parsed.reason, role: normalizeRole(target.role) },
  );
  return { success: true, status: parsed.status };
}

export async function deleteAdminUser(actorUserId, targetUserId) {
  if (Number(actorUserId) === Number(targetUserId)) {
    throw new HttpError(400, "You cannot delete your own administrator account.");
  }
  const db = await getDb();
  const target = db
    ? (await db.select().from(users).where(eq(users.id, targetUserId)).limit(1))[0]
    : memoryUserById(targetUserId);
  if (!target) throw new HttpError(404, "The requested user account was not found.");

  if (normalizeRole(target.role) === "admin") {
    await assertNotLastActiveAdmin(db, targetUserId, "The last active platform administrator cannot be deleted.");
  }

  if (!db) {
    const owned = inMemoryBusinesses.filter(biz => Number(biz.ownerUserId) === Number(targetUserId));
    if (owned.length > 0) {
      throw new HttpError(409, "This user owns business workspaces. Reassign ownership or deactivate the business instead.");
    }
    const observations = memoryApprovalReviewsForCa(targetUserId);
    if (observations.length > 0) {
      throw new HttpError(409, "This professional has recorded review history. Revoke CA access instead of deleting the account.");
    }
    for (let index = inMemoryBusinessMembers.length - 1; index >= 0; index -= 1) {
      if (Number(inMemoryBusinessMembers[index].userId) === Number(targetUserId)) inMemoryBusinessMembers.splice(index, 1);
    }
    for (let index = inMemoryCaAssignments.length - 1; index >= 0; index -= 1) {
      if (Number(inMemoryCaAssignments[index].caUserId) === Number(targetUserId)) inMemoryCaAssignments.splice(index, 1);
    }
    for (let index = inMemoryCaProfiles.length - 1; index >= 0; index -= 1) {
      if (Number(inMemoryCaProfiles[index].userId) === Number(targetUserId)) inMemoryCaProfiles.splice(index, 1);
    }
    inMemoryCaCredentials.delete(Number(targetUserId));
    for (const [openId, user] of Array.from(inMemoryUsers.entries())) {
      if (Number(user.id) === Number(targetUserId)) inMemoryUsers.delete(openId);
    }
    await recordAudit(actorUserId, "USER_DELETED", "user", targetUserId, {
      email: target.email,
      role: normalizeRole(target.role),
    });
    return { success: true, deleted: true };
  }

  const owned = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.ownerUserId, targetUserId)).limit(1);
  if (owned.length > 0) {
    throw new HttpError(409, "This user owns business workspaces. Reassign ownership or deactivate the business instead.");
  }
  const observations = await db.select({ id: caAuditObservations.id })
    .from(caAuditObservations).where(eq(caAuditObservations.caUserId, targetUserId)).limit(1);
  if (observations.length > 0) {
    throw new HttpError(409, "This professional has recorded review history. Revoke CA access instead of deleting the account.");
  }
  const uploaded = await db.select({ id: documents.id }).from(documents)
    .where(eq(documents.uploadedByUserId, targetUserId)).limit(1);
  if (uploaded.length > 0) {
    throw new HttpError(409, "This account is linked to uploaded financial documents. Suspend the account instead to preserve the audit trail.");
  }
  const createdTasks = await db.select({ id: operationalTasks.id }).from(operationalTasks)
    .where(eq(operationalTasks.createdByUserId, targetUserId)).limit(1);
  if (createdTasks.length > 0) {
    throw new HttpError(409, "This account created financial tasks. Suspend the account instead to preserve the audit trail.");
  }
  const auditHistory = await db.select({ id: adminAuditEvents.id }).from(adminAuditEvents)
    .where(eq(adminAuditEvents.actorUserId, targetUserId)).limit(1);
  if (auditHistory.length > 0) {
    throw new HttpError(409, "This account is referenced by the administrative audit trail. Suspend the account instead.");
  }

  await db.transaction(async tx => {
    await tx.delete(caCredentials).where(eq(caCredentials.userId, targetUserId));
    await tx.delete(caProfiles).where(eq(caProfiles.userId, targetUserId));
    await tx.delete(caAssignments).where(eq(caAssignments.caUserId, targetUserId));
    await tx.delete(businessMembers).where(eq(businessMembers.userId, targetUserId));
    await tx.delete(users).where(eq(users.id, targetUserId));
  });

  await recordAudit(actorUserId, "USER_DELETED", "user", targetUserId, {
    email: target.email,
    role: normalizeRole(target.role),
  });
  return { success: true, deleted: true };
}

// -------------------------------------------------------------
// BUSINESS MANAGEMENT
// -------------------------------------------------------------

function businessStatus(row) {
  return row.status === "deactivated" || row.status === "suspended" ? row.status : "active";
}

function shapeBusiness(row, owner, assignedCas, documentCount) {
  return {
    id: row.id,
    name: row.name,
    legalName: row.legalName ?? null,
    businessType: row.businessType,
    industry: row.industry,
    email: row.email ?? owner?.email ?? null,
    phone: row.phone ?? owner?.phone ?? null,
    gstStatus: row.gstStatus,
    gstin: row.gstin ?? null,
    pan: row.pan ?? null,
    country: row.country,
    currency: row.currency,
    status: businessStatus(row),
    ownerUserId: row.ownerUserId,
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
    assignedCas,
    documentCount,
    createdAt: row.createdAt ?? null,
    lastActivity: row.updatedAt ?? row.createdAt ?? null,
  };
}

export async function listAdminBusinesses(input = {}) {
  const { search, status, caId, limit, offset } = adminBusinessQuerySchema.parse(input);
  const db = await getDb();

  if (!db) {
    const { inMemoryDocuments } = await import("./operations.js");
    let rows = inMemoryBusinesses.map(biz => {
      const owner = memoryUserById(biz.ownerUserId) ?? memoryUserByEmail(biz.email);
      const assignedCas = memoryAssignmentsForBusiness(biz.id).map(assignment => {
        const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(assignment.caUserId));
        return {
          userId: assignment.caUserId,
          fullName: profile?.fullName ?? "Chartered Accountant",
          membershipNumber: profile?.membershipNumber ?? null,
          status: profile?.status ?? null,
          assignedAt: assignment.assignedAt ?? null,
        };
      });
      const documentCount = inMemoryDocuments.filter(entry => Number(entry.document?.businessId) === Number(biz.id)).length;
      return shapeBusiness({ ...biz, status: businessStatus(biz) }, owner, assignedCas, documentCount);
    });

    const counts = {
      all: rows.length,
      active: rows.filter(row => row.status === "active").length,
      suspended: rows.filter(row => row.status === "suspended").length,
      deactivated: rows.filter(row => row.status === "deactivated").length,
    };

    if (status !== "all") rows = rows.filter(row => row.status === status);
    if (caId) rows = rows.filter(row => row.assignedCas.some(ca => Number(ca.userId) === Number(caId)));
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(row =>
        row.name.toLowerCase().includes(q)
        || (row.legalName ?? "").toLowerCase().includes(q)
        || (row.gstin ?? "").toLowerCase().includes(q)
        || (row.pan ?? "").toLowerCase().includes(q)
        || (row.email ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
    const total = rows.length;
    return { items: rows.slice(offset, offset + limit), total, limit, offset, counts };
  }

  let caBusinessIds = null;
  if (caId) {
    const assigned = await db
      .select({ businessId: caAssignments.businessId })
      .from(caAssignments)
      .where(and(eq(caAssignments.caUserId, caId), eq(caAssignments.status, "active")));
    caBusinessIds = assigned.map(row => row.businessId);
    if (caBusinessIds.length === 0) {
      return { items: [], total: 0, limit, offset, counts: { all: 0, active: 0, suspended: 0, deactivated: 0 } };
    }
  }

  const conditions = [];
  if (status !== "all") conditions.push(eq(businesses.status, status));
  if (caBusinessIds) conditions.push(inArray(businesses.id, caBusinessIds));
  if (search) {
    const q = `%${search}%`;
    conditions.push(or(
      like(businesses.name, q),
      like(businesses.legalName, q),
      like(businesses.gstin, q),
      like(businesses.pan, q),
      like(businesses.email, q),
    ));
  }
  const where = conditions.length ? and(...conditions) : undefined;

  const rows = await db
    .select({
      business: businesses,
      ownerName: users.name,
      ownerEmail: users.email,
      ownerPhone: users.phone,
    })
    .from(businesses)
    .leftJoin(users, eq(businesses.ownerUserId, users.id))
    .where(where)
    .orderBy(desc(businesses.createdAt))
    .limit(limit)
    .offset(offset);

  const [totalRow] = await db.select({ count: sql`count(*)` }).from(businesses).where(where);
  const [countsRow] = await db
    .select({
      all: sql`count(*)`,
      active: sql`sum(case when status = 'active' then 1 else 0 end)`,
      suspended: sql`sum(case when status = 'suspended' then 1 else 0 end)`,
      deactivated: sql`sum(case when status = 'deactivated' then 1 else 0 end)`,
    })
    .from(businesses);

  const ids = rows.map(row => row.business.id);
  let assignments = [];
  let docCounts = [];
  if (ids.length > 0) {
    assignments = await db
      .select({
        businessId: caAssignments.businessId,
        userId: caProfiles.userId,
        fullName: caProfiles.fullName,
        membershipNumber: caProfiles.membershipNumber,
        status: caProfiles.status,
        assignedAt: caAssignments.assignedAt,
      })
      .from(caAssignments)
      .innerJoin(caProfiles, eq(caAssignments.caUserId, caProfiles.userId))
      .where(and(inArray(caAssignments.businessId, ids), eq(caAssignments.status, "active")));
    docCounts = await db
      .select({ businessId: documents.businessId, count: sql`count(*)` })
      .from(documents)
      .where(inArray(documents.businessId, ids))
      .groupBy(documents.businessId);
  }
  const docMap = new Map(docCounts.map(row => [Number(row.businessId), Number(row.count)]));

  return {
    items: rows.map(({ business, ownerName, ownerEmail, ownerPhone }) => shapeBusiness(
      business,
      { name: ownerName, email: ownerEmail, phone: ownerPhone },
      assignments
        .filter(row => Number(row.businessId) === Number(business.id))
        .map(({ businessId, ...rest }) => rest),
      docMap.get(Number(business.id)) ?? 0,
    )),
    total: Number(totalRow?.count || 0),
    limit,
    offset,
    counts: {
      all: Number(countsRow?.all || 0),
      active: Number(countsRow?.active || 0),
      suspended: Number(countsRow?.suspended || 0),
      deactivated: Number(countsRow?.deactivated || 0),
    },
  };
}

export async function getAdminBusinessDetail(businessId) {
  const db = await getDb();

  if (!db) {
    const biz = memoryBusinessById(businessId);
    if (!biz) throw new HttpError(404, "The requested business was not found.");
    const { inMemoryDocuments, inMemoryTasks, inMemoryGstPreparations } = await import("./operations.js");
    const owner = memoryUserById(biz.ownerUserId) ?? memoryUserByEmail(biz.email);
    const docs = inMemoryDocuments.filter(entry => Number(entry.document?.businessId) === Number(businessId));
    const tasks = inMemoryTasks.filter(task => Number(task.businessId) === Number(businessId));
    const assignedCas = memoryAssignmentsForBusiness(businessId).map(assignment => {
      const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(assignment.caUserId));
      return {
        userId: assignment.caUserId,
        fullName: profile?.fullName ?? "Chartered Accountant",
        membershipNumber: profile?.membershipNumber ?? null,
        status: profile?.status ?? null,
        verified: Boolean(profile?.verifiedAt),
        assignedAt: assignment.assignedAt ?? null,
      };
    });
    const members = [];
    if (owner) {
      members.push({
        id: owner.id,
        name: owner.name ?? null,
        email: owner.email ?? null,
        phone: owner.phone ?? null,
        role: "owner",
      });
    }
    for (const member of inMemoryBusinessMembers) {
      if (Number(member.businessId) !== Number(businessId)) continue;
      if (owner && Number(member.userId) === Number(owner.id)) continue;
      const memberUser = memoryUserById(member.userId);
      if (!memberUser) continue;
      members.push({
        id: memberUser.id,
        name: memberUser.name ?? null,
        email: memberUser.email ?? null,
        phone: memberUser.phone ?? null,
        role: member.role,
      });
    }
    return {
      business: shapeBusiness({ ...biz, status: businessStatus(biz) }, owner, assignedCas, docs.length),
      owner: owner ? publicUser(owner) : null,
      members,
      assignedCas,
      documentStats: {
        total: docs.length,
        extracted: docs.filter(entry => entry.document?.status === "extracted").length,
        needsReview: docs.filter(entry => entry.document?.status === "needs_review").length,
        processing: docs.filter(entry => entry.document?.status === "extracting").length,
        rejected: docs.filter(entry => entry.document?.status === "rejected").length,
      },
      taskSummary: {
        total: tasks.length,
        open: tasks.filter(task => !["completed", "rejected", "accepted"].includes(task.status)).length,
        prepared: tasks.filter(task => ["prepared", "submission_pending"].includes(task.status)).length,
        gstPreparations: inMemoryGstPreparations.filter(prep => Number(prep.businessId) === Number(businessId)).length,
      },
      recentAudit: inMemoryAdminAuditEvents
        .filter(entry => entry.event.entityType === "business" && String(entry.event.entityId) === String(businessId))
        .slice(0, 10),
    };
  }

  const [row] = await db
    .select({
      business: businesses,
      ownerId: users.id,
      ownerName: users.name,
      ownerEmail: users.email,
      ownerPhone: users.phone,
      ownerStatus: users.accountStatus,
    })
    .from(businesses)
    .leftJoin(users, eq(businesses.ownerUserId, users.id))
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!row) throw new HttpError(404, "The requested business was not found.");

  const [docStats] = await db
    .select({
      total: sql`count(*)`,
      extracted: sql`sum(case when status = 'extracted' then 1 else 0 end)`,
      needsReview: sql`sum(case when status = 'needs_review' then 1 else 0 end)`,
      processing: sql`sum(case when status = 'extracting' then 1 else 0 end)`,
      rejected: sql`sum(case when status = 'rejected' then 1 else 0 end)`,
    })
    .from(documents)
    .where(eq(documents.businessId, businessId));

  const members = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: businessMembers.role,
    })
    .from(businessMembers)
    .innerJoin(users, eq(businessMembers.userId, users.id))
    .where(eq(businessMembers.businessId, businessId));

  const assignedCas = await db
    .select({
      userId: caProfiles.userId,
      fullName: caProfiles.fullName,
      membershipNumber: caProfiles.membershipNumber,
      status: caProfiles.status,
      verifiedAt: caProfiles.verifiedAt,
      assignedAt: caAssignments.assignedAt,
    })
    .from(caAssignments)
    .innerJoin(caProfiles, eq(caAssignments.caUserId, caProfiles.userId))
    .where(and(eq(caAssignments.businessId, businessId), eq(caAssignments.status, "active")));

  const [taskStats] = await db
    .select({
      total: sql`count(*)`,
      open: sql`sum(case when status not in ('completed','rejected','accepted') then 1 else 0 end)`,
      prepared: sql`sum(case when status in ('prepared','submission_pending') then 1 else 0 end)`,
    })
    .from(operationalTasks)
    .where(eq(operationalTasks.businessId, businessId));

  const recentAudit = await db
    .select({ event: adminAuditEvents, actorName: users.name, actorEmail: users.email })
    .from(adminAuditEvents)
    .leftJoin(users, eq(adminAuditEvents.actorUserId, users.id))
    .where(and(eq(adminAuditEvents.entityType, "business"), eq(adminAuditEvents.entityId, String(businessId))))
    .orderBy(desc(adminAuditEvents.createdAt))
    .limit(10);

  return {
    business: shapeBusiness(row.business, row, assignedCas.map(ca => ({
      userId: ca.userId,
      fullName: ca.fullName,
      membershipNumber: ca.membershipNumber,
      status: ca.status,
      verified: Boolean(ca.verifiedAt),
      assignedAt: ca.assignedAt,
    })), Number(docStats?.total || 0)),
    owner: row.ownerId
      ? {
          id: row.ownerId,
          name: row.ownerName,
          email: row.ownerEmail,
          phone: row.ownerPhone,
          accountStatus: row.ownerStatus,
        }
      : null,
    members,
    assignedCas: assignedCas.map(ca => ({
      userId: ca.userId,
      fullName: ca.fullName,
      membershipNumber: ca.membershipNumber,
      status: ca.status,
      verified: Boolean(ca.verifiedAt),
      assignedAt: ca.assignedAt,
    })),
    documentStats: {
      total: Number(docStats?.total || 0),
      extracted: Number(docStats?.extracted || 0),
      needsReview: Number(docStats?.needsReview || 0),
      processing: Number(docStats?.processing || 0),
      rejected: Number(docStats?.rejected || 0),
    },
    taskSummary: {
      total: Number(taskStats?.total || 0),
      open: Number(taskStats?.open || 0),
      prepared: Number(taskStats?.prepared || 0),
    },
    recentAudit,
  };
}

export async function createAdminBusiness(actorUserId, input) {
  const parsed = createAdminBusinessSchema.parse(input);
  const db = await getDb();
  const payload = {
    name: parsed.name,
    legalName: parsed.legalName || parsed.name,
    businessType: parsed.businessType,
    industry: parsed.industry,
    email: parsed.email,
    phone: parsed.phone,
    gstStatus: parsed.gstStatus,
    gstin: parsed.gstin || null,
    pan: parsed.pan || null,
    addressLine1: parsed.addressLine1,
    city: parsed.city,
    state: parsed.state,
    postalCode: parsed.postalCode,
    country: parsed.country,
    currency: parsed.currency,
    financialYear: parsed.financialYear,
    taxSystem: parsed.taxSystem,
    ownerUserId: parsed.ownerUserId,
    onboardingStep: 3,
    status: "active",
  };

  if (!db) {
    const owner = memoryUserById(parsed.ownerUserId);
    if (!owner) throw new HttpError(404, "The selected business owner account was not found.");
    if (normalizeRole(owner.role) === "ca") throw new HttpError(400, "A Chartered Accountant cannot own a business workspace.");
    if (owner.accountStatus === "suspended") throw new HttpError(400, "A suspended account cannot own a business workspace.");
    const businessId = nextMemoryId(inMemoryBusinesses);
    inMemoryBusinesses.push({
      id: businessId,
      ...payload,
      onboardingCompletedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    inMemoryBusinessMembers.push({
      id: nextMemoryId(inMemoryBusinessMembers),
      businessId,
      userId: parsed.ownerUserId,
      role: "owner",
      createdAt: new Date(),
    });
    await recordAudit(actorUserId, "BUSINESS_CREATED", "business", businessId, {
      name: parsed.name,
      ownerUserId: parsed.ownerUserId,
      gstin: payload.gstin,
    });
    return { businessId, name: parsed.name };
  }

  const businessId = await db.transaction(async tx => {
    const owner = await tx.select({
      id: users.id,
      role: users.role,
      accountStatus: users.accountStatus,
    }).from(users).where(eq(users.id, parsed.ownerUserId)).limit(1);
    if (!owner[0]) throw new HttpError(404, "The selected business owner account was not found.");
    if (owner[0].role === "ca") throw new HttpError(400, "A Chartered Accountant cannot own a business workspace.");
    if (owner[0].accountStatus === "suspended") throw new HttpError(400, "A suspended account cannot own a business workspace.");

    const inserted = await tx.insert(businesses).values(payload).$returningId();
    const newId = inserted[0]?.id;
    if (!newId) throw new HttpError(500, "The business workspace could not be created.");
    await tx.insert(businessMembers).values({
      businessId: newId,
      userId: parsed.ownerUserId,
      role: "owner",
    });
    return newId;
  });

  await recordAudit(actorUserId, "BUSINESS_CREATED", "business", businessId, {
    name: parsed.name,
    ownerUserId: parsed.ownerUserId,
    gstin: payload.gstin,
  });
  return { businessId, name: parsed.name };
}

export async function updateAdminBusiness(actorUserId, businessId, input) {
  const parsed = updateAdminBusinessSchema.parse(input);
  const db = await getDb();
  const note = parsed.note;
  delete parsed.note;

  const existing = db
    ? (await db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1))[0]
    : memoryBusinessById(businessId);
  if (!existing) throw new HttpError(404, "The requested business was not found.");

  if (!db) {
    if (parsed.ownerUserId && parsed.ownerUserId !== existing.ownerUserId) {
      const owner = memoryUserById(parsed.ownerUserId);
      if (!owner) throw new HttpError(404, "The selected business owner account was not found.");
      const previousOwnerId = existing.ownerUserId;
      inMemoryBusinessMembers.push({
        id: nextMemoryId(inMemoryBusinessMembers),
        businessId,
        userId: parsed.ownerUserId,
        role: "owner",
        createdAt: new Date(),
      });
      const previousMembership = inMemoryBusinessMembers.find(
        member => Number(member.businessId) === Number(businessId) && Number(member.userId) === Number(previousOwnerId),
      );
      if (previousMembership) previousMembership.role = "admin";
    }
    Object.assign(existing, parsed, { updatedAt: new Date() });
    if (parsed.gstin !== undefined) existing.gstin = parsed.gstin || null;
    if (parsed.pan !== undefined) existing.pan = parsed.pan || null;
    await recordAudit(actorUserId, "BUSINESS_UPDATED", "business", businessId, { changes: parsed, note });
    return { success: true };
  }

  await db.transaction(async tx => {
    if (parsed.ownerUserId && Number(parsed.ownerUserId) !== Number(existing.ownerUserId)) {
      const owner = await tx.select({ id: users.id }).from(users).where(eq(users.id, parsed.ownerUserId)).limit(1);
      if (!owner[0]) throw new HttpError(404, "The selected business owner account was not found.");
      await tx.insert(businessMembers).values({
        businessId,
        userId: parsed.ownerUserId,
        role: "owner",
      }).onDuplicateKeyUpdate({ set: { role: "owner" } });
      await tx.update(businessMembers)
        .set({ role: "admin" })
        .where(and(eq(businessMembers.businessId, businessId), eq(businessMembers.userId, existing.ownerUserId)));
    }
    const patch = { ...parsed, updatedAt: new Date() };
    if (Object.keys(patch).length > 0) {
      await tx.update(businesses).set(patch).where(eq(businesses.id, businessId));
    }
  });

  await recordAudit(actorUserId, "BUSINESS_UPDATED", "business", businessId, { changes: parsed, note });
  return { success: true };
}

export async function setAdminBusinessStatus(actorUserId, businessId, input) {
  const parsed = adminBusinessStatusSchema.parse(input);
  const db = await getDb();
  const existing = db
    ? (await db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1))[0]
    : memoryBusinessById(businessId);
  if (!existing) throw new HttpError(404, "The requested business was not found.");

  if (!db) {
    existing.status = parsed.status;
    existing.updatedAt = new Date();
  } else {
    await db.update(businesses).set({ status: parsed.status, updatedAt: new Date() }).where(eq(businesses.id, businessId));
  }

  const action = parsed.status === "active"
    ? "BUSINESS_REACTIVATED"
    : parsed.status === "suspended"
      ? "BUSINESS_SUSPENDED"
      : "BUSINESS_DEACTIVATED";
  await recordAudit(actorUserId, action, "business", businessId, { reason: parsed.reason, status: parsed.status });
  return { success: true, status: parsed.status };
}

/**
 * Deactivation is deliberately a soft state change: financial records,
 * documents, review observations and audit history remain intact.
 */
export async function deactivateAdminBusiness(actorUserId, businessId, reason = "") {
  return setAdminBusinessStatus(actorUserId, businessId, {
    status: "deactivated",
    reason: reason || "Deactivated by a platform administrator.",
  });
}

// -------------------------------------------------------------
// CA GOVERNANCE
// -------------------------------------------------------------

export async function listCaDirectory() {
  const db = await getDb();
  if (!db) {
    return inMemoryCaProfiles.map(profile => {
      const assignments = inMemoryCaAssignments.filter(
        assignment => Number(assignment.caUserId) === Number(profile.userId) && assignment.status === "active",
      );
      const reviews = inMemoryCaObservations.filter(row => Number(row.caUserId) === Number(profile.userId));
      return {
        ...profile,
        verified: Boolean(profile.verifiedAt),
        assignedBusinesses: assignments.map(assignment => ({
          businessId: assignment.businessId,
          businessName: memoryBusinessById(assignment.businessId)?.name ?? "Business workspace",
          assignedAt: assignment.assignedAt ?? null,
        })),
        workload: {
          reviews: reviews.length,
          approvals: reviews.filter(row => row.decision === "approved").length,
        },
      };
    });
  }

  const profiles = await db
    .select({
      id: caProfiles.id,
      userId: caProfiles.userId,
      fullName: caProfiles.fullName,
      email: caProfiles.email,
      phone: caProfiles.phone,
      membershipNumber: caProfiles.membershipNumber,
      firmName: caProfiles.firmName,
      specialization: caProfiles.specialization,
      status: caProfiles.status,
      bio: caProfiles.bio,
      verifiedAt: caProfiles.verifiedAt,
      verifiedByUserId: caProfiles.verifiedByUserId,
      verificationNote: caProfiles.verificationNote,
      createdByAdminId: caProfiles.createdByAdminId,
      createdAt: caProfiles.createdAt,
      updatedAt: caProfiles.updatedAt,
    })
    .from(caProfiles)
    .orderBy(desc(caProfiles.createdAt));

  const assignments = await db
    .select({
      caUserId: caAssignments.caUserId,
      businessId: caAssignments.businessId,
      businessName: businesses.name,
      assignedAt: caAssignments.assignedAt,
    })
    .from(caAssignments)
    .innerJoin(businesses, eq(caAssignments.businessId, businesses.id))
    .where(eq(caAssignments.status, "active"));

  const reviewCounts = await db
    .select({
      caUserId: caAuditObservations.caUserId,
      total: sql`count(*)`,
      approvals: sql`sum(case when decision = 'approved' then 1 else 0 end)`,
    })
    .from(caAuditObservations)
    .groupBy(caAuditObservations.caUserId);
  const reviewMap = new Map(reviewCounts.map(row => [Number(row.caUserId), row]));

  return profiles.map(profile => ({
    ...profile,
    verified: Boolean(profile.verifiedAt),
    assignedBusinesses: assignments
      .filter(row => Number(row.caUserId) === Number(profile.userId))
      .map(({ caUserId, ...rest }) => rest),
    workload: {
      reviews: Number(reviewMap.get(Number(profile.userId))?.total || 0),
      approvals: Number(reviewMap.get(Number(profile.userId))?.approvals || 0),
    },
  }));
}

export async function recordCaVerification(actorUserId, input) {
  const parsed = verifyCaSchema.parse(input);
  const db = await getDb();

  if (!db) {
    const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(parsed.caUserId));
    if (!profile) throw new HttpError(404, "The Chartered Accountant profile was not found.");
    profile.verifiedAt = parsed.verified ? new Date() : null;
    profile.verifiedByUserId = parsed.verified ? actorUserId : null;
    profile.verificationNote = parsed.note || null;
    profile.updatedAt = new Date();
    await recordAudit(
      actorUserId,
      parsed.verified ? "CA_VERIFICATION_RECORDED" : "CA_VERIFICATION_WITHDRAWN",
      "ca_profile",
      parsed.caUserId,
      { membershipNumber: profile.membershipNumber, note: parsed.note || null },
    );
    return { success: true, verified: parsed.verified };
  }

  const profile = await db.select({ userId: caProfiles.userId, membershipNumber: caProfiles.membershipNumber })
    .from(caProfiles).where(eq(caProfiles.userId, parsed.caUserId)).limit(1);
  if (!profile[0]) throw new HttpError(404, "The Chartered Accountant profile was not found.");

  await db.update(caProfiles).set({
    verifiedAt: parsed.verified ? new Date() : null,
    verifiedByUserId: parsed.verified ? actorUserId : null,
    verificationNote: parsed.note || null,
    updatedAt: new Date(),
  }).where(eq(caProfiles.userId, parsed.caUserId));

  await recordAudit(
    actorUserId,
    parsed.verified ? "CA_VERIFICATION_RECORDED" : "CA_VERIFICATION_WITHDRAWN",
    "ca_profile",
    parsed.caUserId,
    { membershipNumber: profile[0].membershipNumber, note: parsed.note || null },
  );
  return { success: true, verified: parsed.verified };
}

export async function updateCaProfessionalDetails(actorUserId, input) {
  const parsed = updateCaProfessionalSchema.parse(input);
  const db = await getDb();
  const { caUserId, note, ...fields } = parsed;

  if (!db) {
    const profile = inMemoryCaProfiles.find(p => Number(p.userId) === Number(caUserId));
    if (!profile) throw new HttpError(404, "The Chartered Accountant profile was not found.");
    Object.assign(profile, fields, { updatedAt: new Date() });
    const user = memoryUserById(caUserId);
    if (user) {
      if (fields.fullName !== undefined) user.name = fields.fullName;
      if (fields.email !== undefined) user.email = fields.email;
      if (fields.phone !== undefined) user.phone = fields.phone;
    }
    await recordAudit(actorUserId, "CA_PROFILE_UPDATED", "ca_profile", caUserId, { fields: Object.keys(fields), note });
    return { success: true };
  }

  const existing = await db.select().from(caProfiles).where(eq(caProfiles.userId, caUserId)).limit(1);
  if (!existing[0]) throw new HttpError(404, "The Chartered Accountant profile was not found.");
  if (fields.email) await assertEmailAvailable(db, fields.email, caUserId);

  await db.transaction(async tx => {
    await tx.update(caProfiles).set({ ...fields, updatedAt: new Date() }).where(eq(caProfiles.userId, caUserId));
    const userPatch = {};
    if (fields.fullName !== undefined) userPatch.name = fields.fullName;
    if (fields.email !== undefined) userPatch.email = fields.email;
    if (fields.phone !== undefined) userPatch.phone = fields.phone;
    if (Object.keys(userPatch).length > 0) {
      await tx.update(users).set({ ...userPatch, updatedAt: new Date() }).where(eq(users.id, caUserId));
    }
  });

  await recordAudit(actorUserId, "CA_PROFILE_UPDATED", "ca_profile", caUserId, { fields: Object.keys(fields), note });
  return { success: true };
}

// -------------------------------------------------------------
// ADMIN DASHBOARD
// -------------------------------------------------------------

export async function getAdminDashboard() {
  const db = await getDb();

  if (!db) {
    const usersList = Array.from(inMemoryUsers.values());
    const activeCas = inMemoryCaProfiles.filter(profile => profile.status === "active");
    const pendingVerification = inMemoryCaProfiles.filter(profile => !profile.verifiedAt);
    const { inMemoryDocuments, inMemoryTasks, inMemoryReviewRequests } = await import("./operations.js");
    const recentUsers = usersList
      .slice()
      .sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0))
      .slice(0, 6)
      .map(publicUser);
    const recentBusinesses = inMemoryBusinesses.slice(0, 6).map(biz => ({
      id: biz.id,
      name: biz.name,
      status: businessStatus(biz),
      createdAt: biz.createdAt ?? null,
      ownerName: memoryUserById(biz.ownerUserId)?.name ?? null,
    }));

    return {
      metrics: {
        totalUsers: usersList.length,
        totalAdmins: usersList.filter(user => normalizeRole(user.role) === "admin").length,
        totalBusinesses: inMemoryBusinesses.length,
        activeBusinesses: inMemoryBusinesses.filter(biz => businessStatus(biz) === "active").length,
        activeCas: activeCas.length,
        pendingCaVerification: pendingVerification.length,
        suspendedAccounts: usersList.filter(user => user.accountStatus === "suspended").length
          + inMemoryCaProfiles.filter(profile => profile.status !== "active").length,
        totalDocuments: inMemoryDocuments.length,
        documentsNeedingReview: inMemoryDocuments.filter(entry => entry.document?.status === "needs_review").length,
        openReviews: inMemoryReviewRequests.filter(request => ["requested", "in_review"].includes(request.status)).length,
        openTasks: inMemoryTasks.filter(task => !["completed", "rejected", "accepted"].includes(task.status)).length,
      },
      recentUsers,
      recentBusinesses,
      pendingVerificationCas: pendingVerification.map(profile => ({
        userId: profile.userId,
        fullName: profile.fullName,
        membershipNumber: profile.membershipNumber,
        createdAt: profile.createdAt ?? null,
      })),
      recentActions: inMemoryAdminAuditEvents.slice(0, 10),
      activity: inMemoryDocuments
        .slice(-8)
        .reverse()
        .map(entry => ({
          documentId: entry.document?.id ?? null,
          name: entry.document?.originalName ?? "Document",
          status: entry.document?.status ?? null,
          businessId: entry.document?.businessId ?? null,
          createdAt: entry.document?.createdAt ?? null,
        })),
    };
  }

  const [userCount] = await db.select({
    total: sql`count(*)`,
    suspended: sql`sum(case when accountStatus = 'suspended' then 1 else 0 end)`,
    admins: sql`sum(case when role = 'admin' then 1 else 0 end)`,
  }).from(users);

  const [businessCount] = await db.select({
    total: sql`count(*)`,
    active: sql`sum(case when status = 'active' then 1 else 0 end)`,
  }).from(businesses);

  const [caCount] = await db.select({
    active: sql`sum(case when status = 'active' then 1 else 0 end)`,
    pendingVerification: sql`sum(case when verifiedAt is null then 1 else 0 end)`,
    nonActive: sql`sum(case when status <> 'active' then 1 else 0 end)`,
  }).from(caProfiles);

  const [docCount] = await db.select({
    total: sql`count(*)`,
    needsReview: sql`sum(case when status = 'needs_review' then 1 else 0 end)`,
  }).from(documents);

  const [taskCount] = await db.select({
    open: sql`sum(case when status not in ('completed','rejected','accepted') then 1 else 0 end)`,
  }).from(operationalTasks);

  const recentUsers = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: users.role,
      accountStatus: users.accountStatus,
      createdAt: users.createdAt,
      lastSignedIn: users.lastSignedIn,
    })
    .from(users)
    .orderBy(desc(users.createdAt))
    .limit(6);

  const recentBusinesses = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      status: businesses.status,
      createdAt: businesses.createdAt,
      ownerName: users.name,
    })
    .from(businesses)
    .leftJoin(users, eq(businesses.ownerUserId, users.id))
    .orderBy(desc(businesses.createdAt))
    .limit(6);

  const pendingVerificationCas = await db
    .select({
      userId: caProfiles.userId,
      fullName: caProfiles.fullName,
      membershipNumber: caProfiles.membershipNumber,
      createdAt: caProfiles.createdAt,
    })
    .from(caProfiles)
    .where(sql`${caProfiles.verifiedAt} is null`)
    .orderBy(desc(caProfiles.createdAt))
    .limit(6);

  const recentActions = await db
    .select({ event: adminAuditEvents, actorName: users.name, actorEmail: users.email })
    .from(adminAuditEvents)
    .leftJoin(users, eq(adminAuditEvents.actorUserId, users.id))
    .orderBy(desc(adminAuditEvents.createdAt))
    .limit(10);

  const activity = await db
    .select({
      documentId: documents.id,
      name: documents.originalName,
      status: documents.status,
      businessId: documents.businessId,
      businessName: businesses.name,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .leftJoin(businesses, eq(documents.businessId, businesses.id))
    .orderBy(desc(documents.createdAt))
    .limit(8);

  return {
    metrics: {
      totalUsers: Number(userCount?.total || 0),
      totalAdmins: Number(userCount?.admins || 0),
      totalBusinesses: Number(businessCount?.total || 0),
      activeBusinesses: Number(businessCount?.active || 0),
      activeCas: Number(caCount?.active || 0),
      pendingCaVerification: Number(caCount?.pendingVerification || 0),
      suspendedAccounts: Number(userCount?.suspended || 0) + Number(caCount?.nonActive || 0),
      totalDocuments: Number(docCount?.total || 0),
      documentsNeedingReview: Number(docCount?.needsReview || 0),
      openTasks: Number(taskCount?.open || 0),
    },
    recentUsers,
    recentBusinesses,
    pendingVerificationCas,
    recentActions,
    activity,
  };
}
