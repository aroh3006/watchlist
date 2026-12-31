// Runs before every test file. Checks the database URL and pins Prisma to it,
// or stops the run with the reason. SKIP_DB_TESTS=1 runs only the tests that
// need no database: Prisma then points at an address nothing listens on.
import { vi } from "vitest";
import { checkTestDatabaseUrl, collectEnv, UNREACHABLE_URL } from "./testDatabase";

const skip = process.env.SKIP_DB_TESTS === "1";
const guard = skip ? null : checkTestDatabaseUrl(collectEnv());
if (!skip && guard && !guard.ok) {
  throw new Error(`Database tests refused to run: ${guard.reason} (SKIP_DB_TESTS=1 runs only the tests that need no database.)`);
}

const url = guard && guard.ok ? guard.url : UNREACHABLE_URL;
process.env.DATABASE_URL = url;
process.env.DATABASE_URL_UNPOOLED = url;
process.env.TEST_DB_AVAILABLE = guard && guard.ok ? "1" : "0";

// The app tidies expired rows for every user now and then. A test must only
// ever delete rows it created, so that housekeeping is switched off here.
vi.mock("@/lib/security/rateLimit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/rateLimit")>()),
  opportunisticCleanup: async () => {},
}));
