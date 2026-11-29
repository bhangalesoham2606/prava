import { HttpError } from "../shared/_core/errors.js";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { COOKIE_NAME, SEED_CA_DEFAULT_PASSWORD, SEED_CA_EMAIL } from "../shared/const.js";
import { adminAuditEvents, caCredentials, caProfiles, users } from "../drizzle/schema.js";
import { getDb } from "./db.js";
import { createAttemptTracker } from "./_core/security.js";
import { getSessionCookieOptions } from "./_core/cookies.js";
import { sdk } from "./_core/sdk.js";

const scryptAsync = promisify(scrypt);

export { SEED_CA_DEFAULT_PASSWORD, SEED_CA_EMAIL };

const caLoginAttempts = createAttemptTracker({ maxAttempts: 5, windowMs: 15 * 60 * 1000 });

export const caLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(256),
});

export async function hashCaPassword(password, salt) {
  const derived = await scryptAsync(password, salt, 64);
  return derived.toString("hex");
}

// In-memory store for local testing without database
export const inMemoryCaProfiles = [
  {
    id: 1,
    userId: 201,
    fullName: "CA Rajesh Verma, FCA",
    email: SEED_CA_EMAIL,
    phone: "+91 98200 12345",
    membershipNumber: "ICAI #409212",
    firmName: "Verma & Associates Chartered Accountants",
    specialization: "GST Filings, Direct Tax & Corporate Audit",
    status: "active",
    bio: "Senior Fellow Chartered Accountant with 14+ years experience in enterprise GST reconciliation, tax litigation, and statutory audit compliance.",
    createdByAdminId: 1,
    verifiedAt: new Date("2026-01-10"),
    verifiedByUserId: 1,
    verificationNote: "Certificate of practice checked manually when access was granted.",
    createdAt: new Date("2026-01-10"),
    updatedAt: new Date("2026-01-10"),
  },
];

export const inMemoryCaCredentials = new Map();

// Initialize default seed password for in-memory CA
let initialized = false;
async function ensureSeedCreds() {
  if (!initialized) {
    const salt = randomBytes(16).toString("hex");
    const hash = await hashCaPassword(SEED_CA_DEFAULT_PASSWORD, salt);
    inMemoryCaCredentials.set(201, { passwordHash: hash, passwordSalt: salt });
    initialized = true;
  }
}

export async function verifyCaPassword(userId, email, supplied) {
  await ensureSeedCreds();
  const db = await getDb();
  if (!db) {
    const inMemProfile = inMemoryCaProfiles.find(p => p.email.toLowerCase() === email.toLowerCase());
    if (!inMemProfile || inMemProfile.status !== "active") return false;
    const cred = inMemoryCaCredentials.get(inMemProfile.userId);
    if (cred) {
      const derived = await hashCaPassword(supplied, cred.passwordSalt);
      return derived === cred.passwordHash;
    }
    if (email.toLowerCase() === SEED_CA_EMAIL.toLowerCase() && supplied === SEED_CA_DEFAULT_PASSWORD) {
      return true;
    }
    return false;
  }

  const profile = await db.select().from(caProfiles).where(eq(caProfiles.userId, userId)).limit(1);
  if (!profile[0] || profile[0].status !== "active") return false;

  const cred = await db.select().from(caCredentials).where(eq(caCredentials.userId, userId)).limit(1);
  if (cred[0]) {
    const derived = await hashCaPassword(supplied, cred[0].passwordSalt);
    return timingSafeEqual(Buffer.from(derived, "hex"), Buffer.from(cred[0].passwordHash, "hex"));
  }

  if (email.toLowerCase() === SEED_CA_EMAIL.toLowerCase() && supplied === SEED_CA_DEFAULT_PASSWORD) {
    return true;
  }

  return false;
}

export async function signInCa(ctx, input) {
  if (!caLoginAttempts.canAttempt(ctx.req)) {
    throw new HttpError(429, "Too many sign-in attempts. Please wait 15 minutes before trying again.");
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const db = await getDb();

  let user;
  let profileStatus = null;
  let profileVerified = false;

  if (db) {
    const userRow = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (userRow[0]) {
      user = userRow[0];
      const caProf = await db.select().from(caProfiles).where(eq(caProfiles.userId, user.id)).limit(1);
      if (caProf[0]) {
        profileStatus = caProf[0].status;
        profileVerified = Boolean(caProf[0].verifiedAt);
      }
    }
  } else {
    // In-memory fallback
    const memProf = inMemoryCaProfiles.find(p => p.email.toLowerCase() === normalizedEmail);
    if (memProf) {
      user = {
        id: memProf.userId,
        openId: `ca-openid-${memProf.userId}`,
        name: memProf.fullName,
        email: memProf.email,
        role: "ca",
        accountStatus: "active",
      };
      profileStatus = memProf.status;
      profileVerified = Boolean(memProf.verifiedAt);
    }
  }

  if (!user || user.role !== "ca") {
    caLoginAttempts.recordFailure(ctx.req);
    throw new HttpError(401, "No Chartered Accountant account found for this email. CA access is granted exclusively by Prava Administrators.");
  }

  if (user.accountStatus === "suspended") {
    throw new HttpError(403, "This account is suspended. Please contact Prava operations.");
  }

  if (profileStatus === "suspended" || profileStatus === "revoked") {
    throw new HttpError(403, `Your Chartered Accountant access has been ${profileStatus} by the administrator. Please contact Prava operations.`);
  }

  // Professional access is only granted after a Prava administrator records the
  // manual verification of the certificate of practice. Prava has no ICAI API.
  if (!profileVerified) {
    throw new HttpError(403, "Your professional verification has not been recorded by a Prava administrator yet.");
  }

  const credentialsAreValid = await verifyCaPassword(user.id, normalizedEmail, input.password);
  if (!credentialsAreValid) {
    caLoginAttempts.recordFailure(ctx.req);
    throw new HttpError(401, "Invalid Chartered Accountant password.");
  }

  caLoginAttempts.clear(ctx.req);

  if (db) {
    await db.insert(adminAuditEvents).values({
      actorUserId: user.id,
      action: "CA_PORTAL_LOGIN",
      entityType: "ca_profile",
      entityId: String(user.id),
      metadata: JSON.stringify({ email: normalizedEmail }),
    });
  }

  const expiresInMs = 12 * 60 * 60 * 1000;
  const token = await sdk.createSessionToken(user.openId, {
    expiresInMs,
    name: user.name ?? "Chartered Accountant",
  });

  ctx.res.cookie(COOKIE_NAME, token, {
    ...getSessionCookieOptions(ctx.req),
    maxAge: expiresInMs,
  });

  return { success: true, redirectTo: "/ca/dashboard" };
}
