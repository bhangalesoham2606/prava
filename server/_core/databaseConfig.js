const MYSQL_URL_ERROR =
  "DATABASE_URL must be a MySQL connection URI (mysql://user:password@host:port/database); this application and its migrations use MySQL.";

export function mysqlDatabaseUrlError(value) {
  if (typeof value !== "string" || !value.trim()) return MYSQL_URL_ERROR;

  try {
    const url = new URL(value);
    if (url.protocol !== "mysql:" || !url.hostname || !url.pathname.slice(1)) {
      return MYSQL_URL_ERROR;
    }
  } catch {
    return MYSQL_URL_ERROR;
  }

  return null;
}

export function assertMysqlDatabaseUrl(value) {
  const error = mysqlDatabaseUrlError(value);
  if (error) {
    const configurationError = new Error(error);
    configurationError.code = "INVALID_DATABASE_URL";
    throw configurationError;
  }
  return value.trim();
}

function parseSslSetting(url, env = process.env) {
  const sslModeParam = (
    url.searchParams.get("ssl-mode") ||
    url.searchParams.get("sslmode") ||
    url.searchParams.get("sslaccept") ||
    ""
  ).trim().toLowerCase();
  const sslParam = (url.searchParams.get("ssl") || "").trim().toLowerCase();
  const envSsl = (env.DB_SSL || env.DATABASE_SSL || "").trim().toLowerCase();
  const rejectUnauthorizedEnv = (env.DB_SSL_REJECT_UNAUTHORIZED || "").trim().toLowerCase();

  const explicitDisable =
    sslParam === "false" ||
    sslParam === "0" ||
    sslModeParam === "disabled" ||
    sslModeParam === "disable" ||
    envSsl === "false" ||
    envSsl === "0";

  if (explicitDisable) {
    return undefined;
  }

  const wantsSsl =
    Boolean(sslModeParam && sslModeParam !== "preferred") ||
    sslParam === "true" ||
    sslParam === "1" ||
    envSsl === "true" ||
    envSsl === "1" ||
    envSsl === "required";

  if (!wantsSsl) {
    if (sslParam.startsWith("{")) {
      try {
        return JSON.parse(url.searchParams.get("ssl"));
      } catch {
        // Fall through to default
      }
    }
    return undefined;
  }

  const rejectUnauthorized =
    rejectUnauthorizedEnv === "true"
      ? true
      : rejectUnauthorizedEnv === "false"
      ? false
      : sslModeParam === "verify_ca" || sslModeParam === "verify_identity" || sslModeParam === "strict";

  return { rejectUnauthorized };
}

/**
 * Builds a mysql2 pool configuration from DATABASE_URL, normalizing TLS/SSL
 * query parameters (such as Railway's ?ssl-mode=REQUIRED) so mysql2 applies
 * them instead of logging invalid-option warnings.
 */
export function buildMysqlPoolConfig(databaseUrl, env = process.env) {
  const normalized = assertMysqlDatabaseUrl(databaseUrl);
  const url = new URL(normalized);
  const ssl = parseSslSetting(url, env);

  // Strip query parameters that mysql2's ConnectionConfig flags as unknown.
  url.searchParams.delete("ssl-mode");
  url.searchParams.delete("sslmode");
  url.searchParams.delete("sslaccept");
  if (ssl !== undefined) {
    url.searchParams.delete("ssl");
  }

  const config = {
    uri: url.toString(),
    waitForConnections: true,
    connectionLimit: Number(env.DB_POOL_LIMIT) > 0 ? Number(env.DB_POOL_LIMIT) : 10,
    maxIdle: Number(env.DB_POOL_LIMIT) > 0 ? Number(env.DB_POOL_LIMIT) : 10,
    idleTimeout: 60_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    connectTimeout: Number(env.DB_CONNECT_TIMEOUT_MS) > 0 ? Number(env.DB_CONNECT_TIMEOUT_MS) : 10_000,
  };

  if (ssl !== undefined) {
    config.ssl = ssl;
  }

  return config;
}
