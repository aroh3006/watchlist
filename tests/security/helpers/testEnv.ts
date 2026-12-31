// Import this FIRST in every security test file. The database itself is chosen
// and guarded by tests/support (setup runs before any test file loads). This
// file sets the other settings the security code reads.
import { randomBytes } from "crypto";
import fs from "fs";
import path from "path";

function loadDotEnv() {
  const file = path.resolve(__dirname, "../../../.env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}

loadDotEnv();

export { TEST_DB_AVAILABLE } from "../../support/status";

process.env.NEXTAUTH_URL ??= "http://localhost:3000";
process.env.NEXTAUTH_SECRET ??= "test-secret-for-vitest-only";
delete process.env.EMAIL_PROVIDER;
// Passkey tests run against localhost, whatever the real .env says.
process.env.PASSKEYS_ENABLED = "true";
process.env.WEBAUTHN_RP_ID = "localhost";
process.env.WEBAUTHN_ORIGIN = "http://localhost:3000";
// A throwaway key for tests. The real one never has to be present here.
process.env.SECURITY_ENCRYPTION_KEY = randomBytes(32).toString("base64");
