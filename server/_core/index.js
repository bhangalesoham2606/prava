import "dotenv/config";

if (!process.env.NODE_ENV) {
  const currentPath = (process.argv[1] || import.meta.url || "").replace(/\\/g, "/");
  if (currentPath.includes("/dist/")) {
    process.env.NODE_ENV = "production";
  }
}

import express from "express";
import { createServer } from "http";
import net from "net";
import fs from "node:fs";
import path from "node:path";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
// Prava Core Server Runtime - Environment Synced
import { registerOAuthRoutes } from "./oauth.js";
import { registerStorageProxy } from "./storageProxy.js";
import apiRouter from "../routes/index.js";
import { serveStatic, setupVite } from "./vite.js";
import { sql } from "drizzle-orm";
import { getDb, verifyDatabaseSchema } from "../db.js";
import { productionRuntimeMiddleware, publicServerError } from "./productionRuntime.js";
import {
  assertProductionEnvironment,
  createOriginGuard,
  createRateLimiter,
  resolveTrustedOrigins,
  securityHeadersMiddleware,
} from "./security.js";

function isPortAvailable(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort = 3000) {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

// Migrations live beside the source, never inside the esbuild bundle, so resolve
// them against the deployed checkout rather than against dist/.
const MIGRATIONS_FOLDER = path.resolve(process.cwd(), "drizzle");

// Health-check view of what boot achieved. Codes only: no messages, hosts or
// credentials, so /api/ready stays safe to expose publicly.
const startupState = {
  migrations: "pending",
  migrationsErrorCode: null,
  migrationsError: null,
};

/**
 * Production migrates on boot so a service created from the Render Dashboard
 * (which has no preDeployCommand) cannot start against a drifted schema.
 * SKIP_STARTUP_MIGRATIONS=true hands migrations back to an explicit release
 * step; RUN_MIGRATIONS_ON_STARTUP=true opts a non-production database in.
 */
function startupMigrationsEnabled() {
  if (process.env.SKIP_STARTUP_MIGRATIONS === "true") return false;
  return process.env.NODE_ENV === "production" || process.env.RUN_MIGRATIONS_ON_STARTUP === "true";
}

/** Keeps connection strings and passwords out of deploy logs. */
function redactDatabaseDetails(message) {
  let text = String(message ?? "");
  const configuredUrl = process.env.DATABASE_URL;
  if (configuredUrl) {
    text = text.split(configuredUrl).join("mysql://***");
    const password = configuredUrl.match(/^mysql:\/\/[^:/@]*:([^@]*)@/)?.[1];
    if (password) text = text.split(password).join("***");
  }
  return text.replace(/mysql:\/\/[^@\s]+@/g, "mysql://***@");
}

// Errors that only mean "this object is already there": exactly what a database
// migrated by hand or by an older toolchain reports for work it already has.
const ALREADY_APPLIED_ERROR_CODES = new Set([
  "ER_TABLE_EXISTS_ERROR",
  "ER_DUP_FIELDNAME",
  "ER_DUP_KEYNAME",
  "ER_CANT_DROP_FIELD_OR_KEY",
  "ER_FK_DUP_NAME",
  "ER_DUP_CONSTRAINT_NAME",
]);

/** Sanitised, log-safe view of a migration failure (drizzle wraps the real one). */
function describeMigrationFailure(error) {
  const source = error?.cause ?? error;
  const code = typeof source?.code === "string" ? source.code : "UNKNOWN";
  const message = redactDatabaseDetails(source?.sqlMessage || source?.message || "unknown migration failure")
    .replace(/\s+/g, " ")
    .slice(0, 200);
  return { code, message };
}

/**
 * A database that predates __drizzle_migrations (or was migrated by hand) holds
 * most of these objects already, so the strict run aborts on the first
 * CREATE TABLE and nothing is recorded. Re-apply the pending files one statement
 * at a time, skipping objects that are already present, and record what ran.
 */
async function reconcileMigrations(db) {
  const pool = db?.$client;
  if (!pool || typeof pool.query !== "function") {
    throw new Error("Migration reconciliation needs the mysql2 connection pool.");
  }
  const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"));
  const tagByTimestamp = new Map((journal.entries || []).map(entry => [entry.when, entry.tag]));
  const migrations = readMigrationFiles({ migrationsFolder: MIGRATIONS_FOLDER });

  await pool.query(
    "create table if not exists `__drizzle_migrations` (id serial primary key, hash text not null, created_at bigint)"
  );
  const [appliedRows] = await pool.query(
    "select created_at from `__drizzle_migrations` order by created_at desc limit 1"
  );
  let lastApplied = Number(appliedRows?.[0]?.created_at ?? 0);

  for (const migration of migrations) {
    if (lastApplied >= migration.folderMillis) continue;
    const tag = tagByTimestamp.get(migration.folderMillis) || String(migration.folderMillis);
    for (const statement of migration.sql) {
      try {
        await pool.query(statement);
      } catch (error) {
        if (error?.code && ALREADY_APPLIED_ERROR_CODES.has(error.code)) continue;
        const failure = describeMigrationFailure(error);
        const wrapped = new Error(`${tag}: ${failure.message}`);
        wrapped.code = failure.code;
        throw wrapped;
      }
    }
    await pool.query(
      "insert into `__drizzle_migrations` (`hash`, `created_at`) values (?, ?)",
      [migration.hash, migration.folderMillis]
    );
    lastApplied = migration.folderMillis;
    console.log(`[Migrations] Reconciled ${tag}`);
  }
}

async function applyStartupMigrations(db) {
  if (!startupMigrationsEnabled()) {
    startupState.migrations = "skipped";
    console.log("[Migrations] Startup migrations are disabled for this environment.");
    return false;
  }
  const journalPath = path.join(MIGRATIONS_FOLDER, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) {
    throw new Error(`Migration journal not found at ${journalPath}`);
  }
  console.log(`[Migrations] Applying pending migrations from ${MIGRATIONS_FOLDER}`);
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  } catch (strictError) {
    // Keep the detail in the deploy log; retry in reconcile mode, which tolerates
    // the objects the existing database already has.
    console.warn("[Migrations] Strict run failed:", describeMigrationFailure(strictError).message);
    console.warn("[Migrations] Reconciling pending migrations against the existing schema.");
    await reconcileMigrations(db);
  }
  startupState.migrations = "applied";
  console.log("[Migrations] Database schema is up to date.");
  return true;
}

async function startServer() {
  // Refuse to serve traffic with an incomplete production configuration.
  assertProductionEnvironment();

  const app = express();
  const server = createServer(app);
  const startedAt = Date.now();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(productionRuntimeMiddleware);
  app.use(securityHeadersMiddleware());
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok", uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) });
  });
  app.get("/api/ready", async (_req, res) => {
    const checks = {
      database: "unknown",
      schema: "unknown",
      migrations: startupState.migrations,
    };
    if (startupState.migrationsErrorCode) checks.migrationsErrorCode = startupState.migrationsErrorCode;
    if (startupState.migrationsError) checks.migrationsError = startupState.migrationsError;
    try {
      const db = await getDb();
      if (!db) {
        // Production refuses to start without a database, so reaching here means
        // the development store is serving deliberately.
        return process.env.NODE_ENV === "production"
          ? res.status(503).json({ status: "unavailable" })
          : res.status(200).json({ status: "ready", storage: "in-memory (development)" });
      }
      await db.execute(sql`select 1`);
      checks.database = "ok";
      // Schema readiness: a deploy that skipped its migrations must fail here
      // rather than accept logins that cannot read users.accountStatus or otpChallenges.
      const schema = await verifyDatabaseSchema(db);
      if (!schema.ok) {
        checks.schema = "missing";
        return res.status(503).json({
          status: "unavailable",
          reason: "schema_drift",
          missing: schema.missing,
          checks,
        });
      }
      checks.schema = "current";
      if (startupState.migrations === "failed") {
        // A partially applied migration leaves unknown drift behind: stay unready
        // so the platform keeps traffic on the previous release.
        return res.status(503).json({ status: "unavailable", checks });
      }
      return res.status(200).json({ status: "ready", storage: "mysql", schema: "current" });
    } catch (error) {
      // Connectivity or schema failure: report unready and log a redacted reason.
      if (checks.database !== "ok") checks.database = "unreachable";
      else checks.schema = "missing";
      console.error("[Ready] Readiness check failed:", redactDatabaseDetails(error.message));
      return res.status(503).json({ status: "unavailable", checks });
    }
  });
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({
    limit: "50mb",
    verify: (req, _res, buffer) => {
      if (req.originalUrl === "/api/billing/webhooks/razorpay") {
        req.rawBody = Buffer.from(buffer);
      }
    },
  }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);

  // Abuse protection: tight limits on credential endpoints, a broad ceiling on
  // the rest of the API. Payment webhooks are exempt because providers retry.
  const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, prefix: "auth" });
  const writeLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 120, prefix: "write" });
  const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 600, prefix: "api" });
  app.use([
    "/api/auth/login",
    "/api/auth/verify-otp",
    "/api/auth/resend-otp",
    "/api/auth/register",
    "/api/auth/forgot-password",
    "/api/auth/admin-login",
    "/api/auth/ca-login",
    "/api/auth/google",
  ], authLimiter);
  app.use("/api", apiLimiter);
  app.use("/api/documents", writeLimiter);
  app.use("/api/invoices", writeLimiter);

  // Cookie-authenticated mutations must originate from a trusted origin.
  app.use("/api", createOriginGuard({
    allowedOrigins: resolveTrustedOrigins(),
    exemptPrefixes: ["/billing/webhooks"],
  }));

  // REST API
  app.use("/api", apiRouter);
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV !== "production") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  app.use((error, req, res, _next) => {
    const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : "unknown";
    console.error(`[${requestId}] Unhandled request error`, error);
    if (res.headersSent) return;
    if (req.accepts("html")) {
      return res.status(500).type("html").send("<!doctype html><html><head><title>Prava is temporarily unavailable</title></head><body><main><h1>We could not complete that request.</h1><p>Please refresh and try again. Reference: " + requestId + "</p></main></body></html>");
    }
    return res.status(500).json(publicServerError(requestId));
  });

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  // Initialize Weaviate Vector Database & RAG Knowledge Base in background
  import("../weaviateVectorDb.js")
    .then((m) => m.initVectorDatabase())
    .then((ok) => {
      if (ok) console.log("[Weaviate] Vector DB & RAG Knowledge Base ready.");
    })
    .catch((err) => {
      console.warn("[Weaviate] Background Vector DB initialization:", err.message);
    });

  server.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${port}/`);
  });

  // Drain in-flight requests, then close the database pool. A second signal or a
  // 15s deadline forces exit so orchestration restarts cannot hang.
  let shuttingDown = false;
  let dbPool = null;
  try {
    const db = await getDb();
    if (db) {
      dbPool = db;
      console.log("[Server] Database connection pool initialized");
      try {
        await applyStartupMigrations(db);
      } catch (error) {
        // Stay alive so /api/ready reports 503: the platform health check then
        // keeps traffic on the previous release instead of exposing users to a
        // half-migrated database.
        startupState.migrations = "failed";
        const failure = describeMigrationFailure(error);
        startupState.migrationsErrorCode = failure.code;
        startupState.migrationsError = failure.message;
        console.error("[Migrations] Startup migration failed:", redactDatabaseDetails(error.message));
      }
    }
  } catch (error) {
    console.error("[Server] Database initialization error:", redactDatabaseDetails(error.message));
  }

  // Clear OTP challenges that expired before this restart. Best-effort: a
  // maintenance failure must never prevent the server from serving traffic.
  if (dbPool) {
    try {
      const schema = await verifyDatabaseSchema(dbPool);
      if (!schema.ok) {
        console.error("[Database] Schema drift detected:", schema.missing);
      }
    } catch (error) {
      console.error("[Database] Schema verification failed:", error?.message || error);
    }

    try {
      const { runPersistentCleanupNow } = await import("../services/otp.service.js");
      await runPersistentCleanupNow();
    } catch (error) {
      console.error("[Server] Startup OTP cleanup failed:", error.message);
    }

    // Restore administrator access for allow-listed, already-existing accounts.
    try {
      const { runAdminBootstrap } = await import("./adminBootstrap.js");
      await runAdminBootstrap(dbPool);
    } catch (error) {
      console.error("[Server] Administrator bootstrap failed:", error.message);
    }
  }

  // Surface the active email transport, and any misconfiguration, in the deploy
  // log rather than on first login. Deliberately not awaited: a slow mail host
  // must never delay startup.
  if (process.env.NODE_ENV === "production") {
    import("../services/emailService.js")
      .then(({ describeEmailTransport, verifyEmailDelivery }) => {
        const transport = describeEmailTransport();
        console.log(
          `[EmailService] Active email transport: ${transport.provider}` +
            (transport.sender ? ` (sender: ${transport.sender})` : "") +
            (transport.configured ? "" : " [credentials missing]")
        );
        return verifyEmailDelivery();
      })
      .then((report) => {
        if (report.ok) {
          console.log(`[EmailService] ${report.message}`);
        } else {
          console.error(
            `[EmailService] Startup email check failed: ${report.message}`,
            report.hint ? `| ${report.hint}` : ""
          );
        }
      })
      .catch((error) => {
        console.error("[EmailService] Startup email check error:", error.message);
      });
  }

  // Documents are the tenant's evidence trail, so prove at boot that they can
  // actually be persisted. A container filesystem is wiped on every deploy;
  // without this check a broken bucket only surfaces days later as dead links.
  if (process.env.NODE_ENV === "production") {
    import("../storage.js")
      .then(({ getStorageHealth }) => getStorageHealth())
      .then((health) => {
        if (health.durable) {
          console.log(`[Storage] Durable document storage ready (bucket: ${health.bucket}).`);
          return;
        }
        console.error(
          `[Storage] Document storage is NOT durable: ${health.probe?.error || "unknown error"}.`,
          `Visible Supabase env vars: ${health.environment?.visibleKeys?.join(", ") || "none"}.`,
          "Uploads will be refused rather than written to the ephemeral container filesystem."
        );
      })
      .catch((error) => {
        console.error("[Storage] Startup storage check error:", error.message);
      });
  }

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] ${signal} received; closing listener.`);
    const deadline = setTimeout(() => {
      console.error("[Server] Graceful shutdown timed out; exiting.");
      process.exit(1);
    }, 15_000);
    deadline.unref();
    server.close(async () => {
      try {
        const poolClient = dbPool?.$client;
        if (poolClient && typeof poolClient.end === "function") {
          await poolClient.end();
        } else if (dbPool && typeof dbPool.end === "function") {
          await dbPool.end();
        }
        console.log("[Server] Database pool closed during shutdown");
      } catch (error) {
        console.error("[Server] Error closing the database pool:", error.message);
      }
      clearTimeout(deadline);
      console.log("[Server] Shutdown complete.");
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  // Protect against unhandled promise rejections that could crash the process
  process.on("unhandledRejection", (reason) => {
    console.error("[Server] Unhandled promise rejection:", reason);
    // Application-specific logging, could also emit metrics
  });
  process.on("uncaughtException", (error) => {
    console.error("[Server] Uncaught exception:", error);
    // Exit non-zero for unforeseen fatal errors
    process.exit(1);
  });
}

startServer().catch(console.error);
