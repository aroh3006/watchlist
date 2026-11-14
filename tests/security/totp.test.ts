import { TEST_DB_AVAILABLE } from "./helpers/testEnv";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret, hmacHex } from "@/lib/security/crypto";
import { consumeRecoveryCode, generateRecoveryCodes, normalizeCode, recoveryRemaining } from "@/lib/security/recovery";
import { ACCOUNT_RULE, secondStepKeys, verifySecondStep } from "@/lib/security/secondStep";
import { beginTotpSetup, codeForStep, confirmTotpSetup, isTotpEnabled, matchTotpStep, TOTP_PERIOD, verifyTotpForUser } from "@/lib/security/totp";
import { cleanupTestRows, createTestUser, freshIp, trackLimiterKey } from "./helpers/db";

const nowStep = () => Math.floor(Date.now() / 1000 / TOTP_PERIOD);

async function enableTotp(userId: string, email: string) {
  const setup = await beginTotpSetup(userId, email);
  expect(await confirmTotpSetup(userId, codeForStep(setup.secret, nowStep()))).toBe(true);
  return setup.secret;
}

describe("encryption helpers", () => {
  it("round trips and ties the ciphertext to one user", () => {
    const enc = encryptSecret("JBSWY3DPEHPK3PXP", "user-a");
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(enc, "user-a")).toBe("JBSWY3DPEHPK3PXP");
    expect(() => decryptSecret(enc, "user-b")).toThrow();
  });

  it("refuses to work without a valid key", () => {
    const saved = process.env.SECURITY_ENCRYPTION_KEY;
    try {
      delete process.env.SECURITY_ENCRYPTION_KEY;
      expect(() => encryptSecret("x", "u")).toThrow(/SECURITY_ENCRYPTION_KEY/);
      process.env.SECURITY_ENCRYPTION_KEY = Buffer.from("too short").toString("base64");
      expect(() => encryptSecret("x", "u")).toThrow(/32 bytes/);
    } finally {
      process.env.SECURITY_ENCRYPTION_KEY = saved;
    }
  });
});

describe("TOTP code matching", () => {
  const secret = "JBSWY3DPEHPK3PXP";
  it("accepts the current step and one step either side", () => {
    const step = nowStep();
    for (const delta of [-1, 0, 1]) {
      expect(matchTotpStep(secret, codeForStep(secret, step + delta))).toBe(step + delta);
    }
  });
  it("rejects a code older or newer than one step", () => {
    const step = nowStep();
    expect(matchTotpStep(secret, codeForStep(secret, step - 3))).toBeNull();
    expect(matchTotpStep(secret, codeForStep(secret, step + 3))).toBeNull();
  });
  it("rejects malformed input", () => {
    expect(matchTotpStep(secret, "12345")).toBeNull();
    expect(matchTotpStep(secret, "abcdef")).toBeNull();
    expect(matchTotpStep(secret, "")).toBeNull();
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("authenticator app (database)", () => {
  afterAll(cleanupTestRows);

  it("stores the secret encrypted, never in plain text", async () => {
    const { user } = await createTestUser();
    const setup = await beginTotpSetup(user.id, user.email);
    const row = await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    expect(row.secretEnc).not.toContain(setup.secret);
    expect(row.secretEnc.startsWith("v1:")).toBe(true);
    expect(decryptSecret(row.secretEnc, user.id)).toBe(setup.secret);
  });

  it("a wrong code does not enable it, a right code does", async () => {
    const { user } = await createTestUser();
    const setup = await beginTotpSetup(user.id, user.email);
    expect(await confirmTotpSetup(user.id, "000000")).toBe(false);
    expect(await isTotpEnabled(user.id)).toBe(false);
    expect(await confirmTotpSetup(user.id, codeForStep(setup.secret, nowStep() - 3))).toBe(false);
    expect(await isTotpEnabled(user.id)).toBe(false);
    expect(await confirmTotpSetup(user.id, codeForStep(setup.secret, nowStep()))).toBe(true);
    expect(await isTotpEnabled(user.id)).toBe(true);
  });

  it("refuses to start setup when it is already on", async () => {
    const { user } = await createTestUser();
    await enableTotp(user.id, user.email);
    await expect(beginTotpSetup(user.id, user.email)).rejects.toThrow("ALREADY_ENABLED");
  });

  it("rejects a wrong code, an expired code and a replayed code", async () => {
    const { user } = await createTestUser();
    const secret = await enableTotp(user.id, user.email);
    const step = nowStep();

    expect(await verifyTotpForUser(user.id, "000000")).toBe(false);
    expect(await verifyTotpForUser(user.id, codeForStep(secret, step - 3))).toBe(false);

    // The code used to confirm setup is already spent.
    expect(await verifyTotpForUser(user.id, codeForStep(secret, step))).toBe(false);

    const next = codeForStep(secret, step + 1);
    expect(await verifyTotpForUser(user.id, next)).toBe(true);
    expect(await verifyTotpForUser(user.id, next)).toBe(false); // replay
    expect(await verifyTotpForUser(user.id, codeForStep(secret, step))).toBe(false); // older step after a newer one
  });

  it("a code for user A does not work for user B", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const secretA = await enableTotp(a.user.id, a.user.email);
    await enableTotp(b.user.id, b.user.email);
    expect(await verifyTotpForUser(b.user.id, codeForStep(secretA, nowStep() + 1))).toBe(false);
  });

  it("locks out after repeated failures, even for a correct code", async () => {
    const { user } = await createTestUser();
    const secret = await enableTotp(user.id, user.email);
    const ip = freshIp();
    for (let i = 0; i < ACCOUNT_RULE.limit; i++) {
      expect(await verifySecondStep(user.id, { method: "totp", code: "000000" }, ip)).toBe("invalid");
    }
    const keys = secondStepKeys(user.id, ip);
    trackLimiterKey(keys.account);
    trackLimiterKey(keys.ip);
    expect(await verifySecondStep(user.id, { method: "totp", code: codeForStep(secret, nowStep() + 1) }, ip)).toBe("locked");
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("recovery codes (database)", () => {
  afterAll(cleanupTestRows);

  it("makes ten codes and stores only keyed hashes", async () => {
    const { user } = await createTestUser();
    const codes = await generateRecoveryCodes(user.id);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    const rows = await prisma.recoveryCode.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(10);
    for (const code of codes) {
      expect(JSON.stringify(rows)).not.toContain(normalizeCode(code));
    }
    expect(rows.map((r) => r.codeHash)).toContain(hmacHex(normalizeCode(codes[0])));
    expect(await recoveryRemaining(user.id)).toBe(10);
  });

  it("each code works once only", async () => {
    const { user } = await createTestUser();
    const codes = await generateRecoveryCodes(user.id);
    expect(await consumeRecoveryCode(user.id, codes[0])).toBe(true);
    expect(await consumeRecoveryCode(user.id, codes[0])).toBe(false);
    expect(await recoveryRemaining(user.id)).toBe(9);
    // dashes, case and spaces do not matter
    expect(await consumeRecoveryCode(user.id, codes[1].toUpperCase().replace(/-/g, " "))).toBe(true);
    expect(await consumeRecoveryCode(user.id, "not-a-real-code-at-all")).toBe(false);
  });

  it("a recovery code for user A does not work for user B", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const codesA = await generateRecoveryCodes(a.user.id);
    await generateRecoveryCodes(b.user.id);
    expect(await consumeRecoveryCode(b.user.id, codesA[0])).toBe(false);
  });

  it("regenerating invalidates the whole old set", async () => {
    const { user } = await createTestUser();
    const oldCodes = await generateRecoveryCodes(user.id);
    const newCodes = await generateRecoveryCodes(user.id);
    expect(await consumeRecoveryCode(user.id, oldCodes[0])).toBe(false);
    expect(await consumeRecoveryCode(user.id, newCodes[0])).toBe(true);
    expect(await prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(10);
  });
});
