import fs from "fs";
import path from "path";

/**
 * Safety checks for the database the tests run against. Tests create and
 * delete their own rows there, so the URL is checked before anything connects.
 * The check refuses rather than guesses.
 */

export const PRODUCTION_HOST_MARKER = "ep-old-pond";
/** Where Prisma points when no test database is allowed. Nothing listens here. */
export const UNREACHABLE_URL = "postgresql://blocked:blocked@127.0.0.1:1/blocked";

export type TestDbEnv = Record<string, string | undefined>;

export type GuardResult =
  | { ok: true; url: string; host: string }
  | { ok: false; kind: "unset" | "refused"; reason: string };

/** Host with the pooler suffix removed, so a pooled and a direct URL to one database compare equal. */
function normalizedHost(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/-pooler(?=\.|$)/, "");
  } catch {
    return null;
  }
}

/**
 * The URL must be a Postgres URL and must not be production. It must also
 * match TEST_DATABASE_HOST_MARKER, a part of the allowed host that lives only
 * in the local .env. That makes the marker a required allow list: with no
 * marker, or a marker that does not match, nothing runs.
 */
export function checkTestDatabaseUrl(env: TestDbEnv): GuardResult {
  const url = env.TEST_DATABASE_URL;
  if (!url) {
    return { ok: false, kind: "unset", reason: "TEST_DATABASE_URL is not set." };
  }
  const refuse = (reason: string): GuardResult => ({ ok: false, kind: "refused", reason });

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse("TEST_DATABASE_URL is not a valid URL.");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    return refuse("TEST_DATABASE_URL must be a Postgres URL.");
  }
  if (env.NODE_ENV === "production" || env.VERCEL) {
    return refuse("Refusing to run database tests in a production environment.");
  }

  const host = parsed.hostname.toLowerCase();
  if (host.includes(PRODUCTION_HOST_MARKER)) {
    return refuse("TEST_DATABASE_URL points at the production database.");
  }
  if (normalizedHost(env.PROD_DATABASE_URL) === normalizedHost(url)) {
    return refuse("TEST_DATABASE_URL points at the same database as PROD_DATABASE_URL.");
  }

  const marker = (env.TEST_DATABASE_HOST_MARKER ?? "").trim().toLowerCase();
  if (marker.length < 8) {
    return refuse("TEST_DATABASE_HOST_MARKER is not set (at least 8 characters, part of the allowed host name).");
  }
  if (!host.includes(marker)) {
    return refuse("TEST_DATABASE_URL does not match TEST_DATABASE_HOST_MARKER.");
  }
  return { ok: true, url, host };
}

export function readDotEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/\r$/, "").replace(/^"|"$/g, "");
  }
  return out;
}

/** Settings from .env plus the real environment (the environment wins). */
export function collectEnv(root = path.resolve(__dirname, "../..")): TestDbEnv {
  const env: TestDbEnv = readDotEnv(path.join(root, ".env"));
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  return env;
}
