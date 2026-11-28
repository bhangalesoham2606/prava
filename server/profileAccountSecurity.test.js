import { describe, expect, it } from "vitest";
import { inMemoryUsers } from "./db.js";
import { logoutOtherSessions, requestAccountDeletion, updateProfile } from "./controllers/user.controller.js";
import { getAdminUsersList, setUserAccountStatus } from "./services/adminPlatformService.js";

describe("Account & Security controller + Admin User Management", () => {
  it("persists user profile updates (name, email, phone) in-memory/DB store", async () => {
    const openId = "user-profile-test-openid";
    const user = {
      id: 8801,
      openId,
      name: "Initial Name",
      email: "initial@prava.in",
      phone: "+919820011111",
      role: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    inMemoryUsers.set(openId, user);
    try {
      const updated = await updateProfile(user, {
        name: "Updated Founder",
        email: "updated@prava.in",
        phone: "+919820022222",
      });
      expect(updated.name).toBe("Updated Founder");
      expect(updated.email).toBe("updated@prava.in");
      expect(updated.phone).toBe("+919820022222");
      expect(inMemoryUsers.get(openId).name).toBe("Updated Founder");
    } finally {
      inMemoryUsers.delete(openId);
    }
  });

  it("logs out other sessions and logs account deletion requests safely", async () => {
    const user = { id: 8802, openId: "user-session-test", email: "sec@prava.in" };
    const logoutRes = await logoutOtherSessions(user, "current-token-sig");
    expect(logoutRes.success).toBe(true);

    await expect(requestAccountDeletion(user, { confirmation: "NOPE" })).rejects.toThrow();
    const delRes = await requestAccountDeletion(user, { confirmation: "DELETE", reason: "Testing" });
    expect(delRes.success).toBe(true);
    expect(delRes.status).toBe("pending_review");
  });

  it("supports admin user search, role filtering, and account status changes", async () => {
    const openId = "user-admin-mgmt-test";
    inMemoryUsers.set(openId, {
      id: 8803,
      openId,
      name: "Managed Tenant",
      email: "tenant@prava.in",
      role: "user",
      status: "active",
      createdAt: new Date(),
    });
    try {
      const list = await getAdminUsersList({ search: "Managed Tenant", role: "user" });
      expect(list.total).toBeGreaterThanOrEqual(1);
      expect(list.users.some((u) => u.id === 8803)).toBe(true);

      const suspended = await setUserAccountStatus(1, 8803, "suspended", "Audit test");
      expect(suspended.status).toBe("suspended");
      expect(inMemoryUsers.get(openId).status).toBe("suspended");

      // Admin cannot suspend themselves
      await expect(setUserAccountStatus(1, 1, "suspended", "Self")).rejects.toThrow(/cannot deactivate or suspend their own/i);
    } finally {
      inMemoryUsers.delete(openId);
    }
  });
});
