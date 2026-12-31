import { describe, expect, it } from "vitest";
import { checkTestDatabaseUrl, UNREACHABLE_URL } from "./testDatabase";

const DEV = "postgresql://u:p@ep-devbranch-654321-pooler.us-east-1.aws.neon.tech/db";
const PROD = "postgresql://u:p@ep-old-pond-abc123-pooler.us-east-1.aws.neon.tech/db";

const good = {
  TEST_DATABASE_URL: DEV,
  TEST_DATABASE_HOST_MARKER: "ep-devbranch-654321",
  // The app and the tests may share the dev branch.
  DATABASE_URL: DEV,
  DATABASE_URL_UNPOOLED: DEV.replace("-pooler", ""),
};

function reason(env: Record<string, string | undefined>) {
  const r = checkTestDatabaseUrl(env);
  return r.ok ? "ok" : r.reason;
}

describe("checkTestDatabaseUrl", () => {
  it("accepts the dev branch when the marker matches, even though the app uses it too", () => {
    const r = checkTestDatabaseUrl(good);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.url).toBe(DEV);
  });

  it("reports an unset URL as unset, not refused", () => {
    const r = checkTestDatabaseUrl({ ...good, TEST_DATABASE_URL: undefined });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.kind).toBe("unset");
  });

  it("refuses a production host", () => {
    expect(reason({ ...good, TEST_DATABASE_URL: PROD, TEST_DATABASE_HOST_MARKER: "ep-old-pond-abc123" })).toMatch(/production/);
  });

  it("refuses the production URL when it is set under its own name, pooled or direct", () => {
    const env = { ...good, PROD_DATABASE_URL: DEV };
    expect(reason(env)).toMatch(/PROD_DATABASE_URL/);
    expect(reason({ ...env, PROD_DATABASE_URL: DEV.replace("-pooler", "") })).toMatch(/PROD_DATABASE_URL/);
  });

  it("requires the host marker, so no marker means no run", () => {
    expect(reason({ ...good, TEST_DATABASE_HOST_MARKER: undefined })).toMatch(/MARKER/);
    expect(reason({ ...good, TEST_DATABASE_HOST_MARKER: "" })).toMatch(/MARKER/);
    expect(reason({ ...good, TEST_DATABASE_HOST_MARKER: "short" })).toMatch(/MARKER/);
  });

  it("refuses a marker that does not match the host", () => {
    expect(reason({ ...good, TEST_DATABASE_HOST_MARKER: "ep-someother-999999" })).toMatch(/does not match/);
  });

  it("matches the marker without regard to case", () => {
    expect(checkTestDatabaseUrl({ ...good, TEST_DATABASE_HOST_MARKER: "EP-DEVBRANCH-654321" }).ok).toBe(true);
  });

  it("refuses in a production environment", () => {
    expect(reason({ ...good, NODE_ENV: "production" })).toMatch(/production environment/);
    expect(reason({ ...good, VERCEL: "1" })).toMatch(/production environment/);
  });

  it("refuses a URL that is not Postgres or not a URL", () => {
    expect(reason({ ...good, TEST_DATABASE_URL: "file:./dev.db" })).toMatch(/Postgres|valid URL/);
    expect(reason({ ...good, TEST_DATABASE_URL: "not a url" })).toMatch(/valid URL/);
  });

  it("has a dead fallback address that is not a real host", () => {
    expect(new URL(UNREACHABLE_URL).hostname).toBe("127.0.0.1");
  });
});
