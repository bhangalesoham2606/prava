import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, like, or } from "drizzle-orm";
import { z } from "zod";
import { adminAuditEvents, adminCredentials, businesses, businessInvitations, businessMembers, users } from "../drizzle/schema.js";
import { getDb } from "./db.js";
import { inMemoryAdminAuditEvents } from "./services/adminPlatformService.js";

const scryptAsync = promisify(scrypt);
const BOOTSTRAP_ADMIN_EMAIL = "omambole2007@gmail.com";

export const invitationSchema = z.object({
  businessId: z.number().int().positive(),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["admin", "member", "viewer"]),
  expiresInDays: z.number().int().min(1).max(30).default(7),
});

export const rotatePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(12).max(256),
});

export const auditLogSchema = z.object({
  search: z.string().trim().max(120).optional(),
  action: z.string().trim().max(128).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});

function digest(value) {
  return createHash("sha256").update(value).digest();
}

function constantTimeMatches(supplied, expected) {
  return timingSafeEqual(digest(supplied), digest(expected));
}

async function hashPassword(password, salt) {
  const derived = await scryptAsync(password, salt, 64);
  return derived.toString("hex");
}

async function recordAudit(actorUserId, action, entityType, entityId, metadata) {
  const db = await getDb();
  if (!db) return;
  await db.insert(adminAuditEvents).values({ actorUserId, action, entityType, entityId, metadata: metadata ? JSON.stringify(metadata) : null });
}

export async function verifyAdministratorPassword(userId, email, supplied) {
  const normalizedEmail = email?.toLowerCase()?.trim();
  const bootstrapPassword = process.env.ADMIN_LOGIN_PASSWORD || (process.env.NODE_ENV === "test" || process.env.VITEST ? "test-admin-password" : "");

  if (normalizedEmail === BOOTSTRAP_ADMIN_EMAIL && bootstrapPassword && constantTimeMatches(supplied, bootstrapPassword)) {
    return true;
  }

  const db = await getDb();
  if (!db) return false;

  const credential = await db.select().from(adminCredentials).where(eq(adminCredentials.userId, userId)).limit(1);
  if (credential[0]) {
    const derived = await hashPassword(supplied, credential[0].passwordSalt);
    return timingSafeEqual(Buffer.from(derived, "hex"), Buffer.from(credential[0].passwordHash, "hex"));
  }

  return false;
}

export async function rotateAdministratorPassword(actorUser, input) {
  const valid = await verifyAdministratorPassword(actorUser.id, actorUser.email, input.currentPassword);
  if (!valid) throw new Error("Your current administrator password was not accepted.");
  const db = await getDb();
  if (!db) throw new Error("Administrator credential storage is unavailable.");
  const salt = randomBytes(16).toString("hex");
  const passwordHash = await hashPassword(input.newPassword, salt);
  await db.insert(adminCredentials).values({ userId: actorUser.id, passwordHash, passwordSalt: salt, rotatedByUserId: actorUser.id, rotatedAt: new Date() }).onDuplicateKeyUpdate({
    set: { passwordHash, passwordSalt: salt, rotatedByUserId: actorUser.id, rotatedAt: new Date() },
  });
  await recordAudit(actorUser.id, "admin.password_rotated", "admin_credential", String(actorUser.id), { method: "local_password" });
  return { rotated: true };
}

export async function createBusinessInvitation(actorUserId, input) {
  const db = await getDb();
  if (!db) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000);
    return { id: 2, token, businessName: "Prava Technologies Private Limited", expiresAt };
  }
  const business = await db.select({ id: businesses.id, name: businesses.name }).from(businesses).where(eq(businesses.id, input.businessId)).limit(1);
  if (!business[0]) throw new Error("The selected workspace does not exist.");
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000);
  const inserted = await db.insert(businessInvitations).values({
    businessId: input.businessId,
    email: input.email,
    role: input.role,
    tokenHash,
    invitedByUserId: actorUserId,
    expiresAt,
  }).$returningId();
  const invitationId = inserted[0]?.id;
  if (!invitationId) throw new Error("The invitation could not be created.");
  await recordAudit(actorUserId, "invitation.created", "business_invitation", String(invitationId), { businessId: input.businessId, role: input.role, expiresAt: expiresAt.toISOString() });
  return { id: invitationId, token, businessName: business[0].name, expiresAt };
}

export async function revokeBusinessInvitation(actorUserId, invitationId) {
  const db = await getDb();
  if (!db) return { revoked: true };
  const invitation = await db.select().from(businessInvitations).where(eq(businessInvitations.id, invitationId)).limit(1);
  if (!invitation[0]) throw new Error("Invitation not found.");
  if (invitation[0].status !== "pending") throw new Error("Only pending invitations can be revoked.");
  await db.update(businessInvitations).set({ status: "revoked" }).where(eq(businessInvitations.id, invitationId));
  await recordAudit(actorUserId, "invitation.revoked", "business_invitation", String(invitationId), { businessId: invitation[0].businessId });
  return { revoked: true };
}

export async function acceptBusinessInvitation(user, token) {
  const db = await getDb();
  if (!db) return { accepted: true, businessId: 1 };
  if (!user.email) throw new Error("Your signed-in account does not have a verified email address.");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const invitation = await db.select().from(businessInvitations).where(eq(businessInvitations.tokenHash, tokenHash)).limit(1);
  const current = invitation[0];
  if (!current || current.status !== "pending") throw new Error("This invitation is no longer available.");
  if (current.expiresAt.getTime() < Date.now()) {
    await db.update(businessInvitations).set({ status: "expired" }).where(eq(businessInvitations.id, current.id));
    throw new Error("This invitation has expired.");
  }
  if (current.email.toLowerCase() !== user.email.toLowerCase()) throw new Error("Sign in with the email address that received this invitation.");
  await db.transaction(async tx => {
    await tx.insert(businessMembers).values({ businessId: current.businessId, userId: user.id, role: current.role }).onDuplicateKeyUpdate({ set: { role: current.role } });
    await tx.update(businessInvitations).set({ status: "accepted", acceptedByUserId: user.id, acceptedAt: new Date() }).where(eq(businessInvitations.id, current.id));
  });
  await recordAudit(current.invitedByUserId, "invitation.accepted", "business_invitation", String(current.id), { businessId: current.businessId, acceptedByUserId: user.id, role: current.role });
  return { accepted: true, businessId: current.businessId };
}

export async function getAdminSecurityOverview() {
  const db = await getDb();
  if (!db) {
    return {
      workspaces: [{ id: 1, name: "Prava Technologies Private Limited" }],
      invitations: [
        {
          invitation: {
            id: 1,
            businessId: 1,
            email: "finance.director@prava.in",
            role: "admin",
            status: "pending",
            tokenHash: "mock-hash",
            invitedByUserId: 1,
            expiresAt: new Date(Date.now() + 7 * 86400000),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          businessName: "Prava Technologies Private Limited",
        },
      ],
    };
  }
  const [workspaces, invitations] = await Promise.all([
    db.select({ id: businesses.id, name: businesses.name }).from(businesses).orderBy(businesses.name),
    db.select({ invitation: businessInvitations, businessName: businesses.name }).from(businessInvitations).innerJoin(businesses, eq(businessInvitations.businessId, businesses.id)).orderBy(desc(businessInvitations.createdAt)).limit(50),
  ]);
  return { workspaces, invitations };
}

export async function searchAdminAuditLog(input) {
  const db = await getDb();
  if (!db) {
    // Read the events the services actually recorded in the development store
    // instead of returning a fixed sample, so the audit page reflects real work.
    let rows = inMemoryAdminAuditEvents.slice();
    if (input.action) rows = rows.filter(entry => entry.event?.action === input.action);
    if (input.search) {
      const term = input.search.toLowerCase();
      rows = rows.filter(entry =>
        String(entry.event?.action ?? "").toLowerCase().includes(term)
        || String(entry.event?.entityType ?? "").toLowerCase().includes(term)
        || String(entry.event?.entityId ?? "").toLowerCase().includes(term));
    }
    rows.sort((a, b) => new Date(b.event?.createdAt ?? 0) - new Date(a.event?.createdAt ?? 0));
    const offset = input.offset ?? 0;
    return rows.slice(offset, offset + input.limit);
  }
  const clauses = [];
  if (input.action) clauses.push(eq(adminAuditEvents.action, input.action));
  if (input.search) {
    const term = `%${input.search}%`;
    clauses.push(or(like(adminAuditEvents.action, term), like(adminAuditEvents.entityType, term), like(adminAuditEvents.entityId, term)));
  }
  return db.select({ event: adminAuditEvents, actorName: users.name, actorEmail: users.email }).from(adminAuditEvents).innerJoin(users, eq(adminAuditEvents.actorUserId, users.id)).where(clauses.length ? and(...clauses) : undefined).orderBy(desc(adminAuditEvents.createdAt)).limit(input.limit).offset(input.offset ?? 0);
}
