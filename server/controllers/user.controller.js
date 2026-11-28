import { z } from "zod";
import { HttpError } from "../../shared/_core/errors.js";
import { getUserById, getUserByIdentifier, updateUserPassword, updateUserProfile, verifyPassword } from "../db.js";
import { verifyAdministratorPassword } from "../adminSecurity.js";
import { revokeAllUserSessions } from "../services/session.service.js";
import { adminAuditEvents } from "../../drizzle/schema.js";
import { getDb } from "../db.js";

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320).optional().nullable(),
  phone: z.string().trim().max(32).optional().nullable(),
});

export const deleteRequestSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  confirmation: z.literal("DELETE"),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z.string().min(8, "New password must be at least 8 characters long.").max(256),
  confirmPassword: z.string().min(8, "Confirm password is required.").max(256),
});

/**
 * Changes password from within user's profile settings.
 */
export async function changePassword(user, rawInput) {
  if (!user) throw new HttpError(401, "Authentication required.");

  const input = changePasswordSchema.parse(rawInput);

  if (input.newPassword !== input.confirmPassword) {
    throw new HttpError(400, "New password and confirmation password do not match.");
  }

  if (input.newPassword === input.currentPassword) {
    throw new HttpError(400, "New password cannot be the same as your current password.");
  }

  // Find user across MySQL or in-memory store
  const targetUser =
    (user.id ? await getUserById(user.id) : null) ||
    (user.email || user.phone ? await getUserByIdentifier(user.email || user.phone) : null);

  if (!targetUser) {
    throw new HttpError(404, "User account not found.");
  }

  // Verify Current Password
  let isCurrentValid = false;
  if (targetUser.email === "omambole2007@gmail.com") {
    isCurrentValid = await verifyAdministratorPassword(targetUser.id, targetUser.email, input.currentPassword);
  } else if (targetUser.passwordHash && targetUser.passwordSalt) {
    isCurrentValid = verifyPassword(input.currentPassword, targetUser.passwordHash, targetUser.passwordSalt);
  } else {
    throw new HttpError(
      400,
      "No password is configured for this account. Use 'Forgot password?' to set a password."
    );
  }

  if (!isCurrentValid) {
    throw new HttpError(400, "Current password is incorrect.");
  }

  // Hash new password and save
  await updateUserPassword(targetUser.id, input.newPassword);

  // Invalidate other active sessions for this user
  if (targetUser.openId) {
    revokeAllUserSessions(targetUser.openId);
  }

  return {
    success: true,
    message: "Your password has been changed successfully.",
  };
}

/**
 * Returns security and identity metadata for the Profile page.
 */
export async function getSecurityProfile(user) {
  if (!user) throw new HttpError(401, "Authentication required.");

  const fullUser = (user.id ? await getUserById(user.id) : null) || user;

  return {
    id: fullUser.id,
    name: fullUser.name || "Business User",
    email: fullUser.email || null,
    phone: fullUser.phone || null,
    role: fullUser.role || "owner",
    accountStatus: "active",
    twoFactorStatus: "enforced_otp",
    verificationChannels: {
      email: Boolean(fullUser.email),
      sms: Boolean(fullUser.phone),
    },
    lastSignedIn: fullUser.lastSignedIn || new Date(),
    createdAt: fullUser.createdAt || new Date(),
  };
}

export async function updateProfile(user, rawInput) {
  if (!user) throw new HttpError(401, "Authentication required.");
  const input = updateProfileSchema.parse(rawInput);
  let updated;
  try {
    updated = await updateUserProfile(user.id, input);
  } catch (err) {
    throw new HttpError(400, err.message || "Could not update profile.");
  }
  if (!updated) throw new HttpError(404, "User account not found.");
  return {
    id: updated.id,
    name: updated.name,
    email: updated.email,
    phone: updated.phone,
    role: updated.role,
    updatedAt: updated.updatedAt,
  };
}

export async function logoutOtherSessions(user, currentToken) {
  if (!user) throw new HttpError(401, "Authentication required.");
  if (user.openId) {
    revokeAllUserSessions(user.openId, currentToken || null);
  }
  return {
    success: true,
    message: "All other active sessions have been signed out.",
  };
}

export async function requestAccountDeletion(user, rawInput) {
  if (!user) throw new HttpError(401, "Authentication required.");
  const input = deleteRequestSchema.parse(rawInput);
  const db = await getDb();
  if (db) {
    await db.insert(adminAuditEvents).values({
      actorUserId: user.id,
      action: "user.account_deletion_requested",
      entityType: "user",
      entityId: String(user.id),
      metadata: JSON.stringify({
        email: user.email || null,
        reason: input.reason || "User requested account deletion",
        requestedAt: new Date().toISOString(),
      }),
    });
  }
  return {
    success: true,
    status: "pending_review",
    message: "Account deletion request logged. Financial and statutory audit records are retained per compliance rules.",
  };
}
