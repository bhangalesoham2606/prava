import { ENV } from "./env.js";
import { sdk } from "./sdk.js";
import { getBusinessForUser } from "../db.js";
import { getAssignedWorkspacesForCa } from "../caManagement.js";

export function storageCachePolicy(key) {
  return key.includes("/") ? "private, no-store" : "public, max-age=300, stale-while-revalidate=86400";
}

function isSafeStorageKey(key) {
  if (!key || typeof key !== "string") return false;
  if (key.includes("\0") || key.includes("\\")) return false;
  const segments = key.split("/");
  return !segments.some((seg) => seg === ".." || seg === ".");
}

function extractBusinessIdFromKey(key) {
  const match = /^businesses\/(\d+)\//.exec(key.replace(/^\/+/, ""));
  return match ? Number(match[1]) : null;
}

async function authorizeStorageAccess(req, key) {
  let user;
  try {
    user = await sdk.authenticateRequest(req);
  } catch {
    return { allowed: false, status: 401, message: "Authentication required to access stored documents." };
  }

  if (user.role === "admin") {
    return { allowed: true, user };
  }

  const businessId = extractBusinessIdFromKey(key);
  if (!businessId) {
    return { allowed: false, status: 403, message: "You do not have permission to access this storage object." };
  }

  const member = await getBusinessForUser(businessId, user.id);
  if (member) {
    return { allowed: true, user };
  }

  if (user.role === "ca") {
    const assigned = await getAssignedWorkspacesForCa(user.id);
    if (assigned.some((biz) => Number(biz.id) === businessId)) {
      return { allowed: true, user };
    }
  }

  return { allowed: false, status: 403, message: "You do not have permission to access documents for this workspace." };
}

export function registerStorageProxy(app) {
  app.get("/manus-storage/*", async (req, res) => {
    const key = (req.params[0] || "").replace(/^\/+/, "");
    if (!key || !isSafeStorageKey(key)) {
      res.status(400).send("Invalid storage key");
      return;
    }

    if (extractBusinessIdFromKey(key)) {
      const authz = await authorizeStorageAccess(req, key);
      if (!authz.allowed) {
        return res.status(authz.status).json({ error: { message: authz.message } });
      }
    }

    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(500).send("Storage proxy not configured");
      return;
    }

    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/"
      );
      forgeUrl.searchParams.set("path", key);

      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` },
      });

      if (!forgeResp.ok) {
        const body = await forgeResp.text().catch(() => "");
        console.error(`[StorageProxy] forge error: ${forgeResp.status} ${body}`);
        res.status(502).send("Storage backend error");
        return;
      }

      const { url } = await forgeResp.json();
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }

      // Top-level keys are application-owned public assets (such as the public
      // hero image). Tenant documents are stored under a path such as
      // `businesses/<id>/...` and must remain private and non-cacheable.
      res.set("Cache-Control", storageCachePolicy(key));
      res.redirect(307, url);
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      res.status(502).send("Storage proxy error");
    }
  });

  app.get("/api/storage/*", async (req, res) => {
    try {
      const { getSupabaseFile } = await import("../storage.js");
      let key;
      try {
        key = decodeURIComponent(req.params[0] || "").replace(/^\/+/, "");
      } catch {
        return res.status(400).send("Invalid storage key");
      }
      if (!isSafeStorageKey(key)) {
        return res.status(400).send("Invalid storage key");
      }
      const authz = await authorizeStorageAccess(req, key);
      if (!authz.allowed) {
        return res.status(authz.status).json({ error: { message: authz.message } });
      }
      const file = await getSupabaseFile(key);
      if (!file) return res.status(404).send("File not found in storage");
      res.setHeader("Content-Type", file.contentType);
      res.setHeader("Content-Disposition", "inline");
      res.setHeader("Cache-Control", "private, no-store");
      res.send(file.buffer);
    } catch (err) {
      console.error("[StorageProxy api] error:", err);
      res.status(500).send("Storage error");
    }
  });
}
