import { TEST_DB_AVAILABLE } from "./helpers/testEnv";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { authorizeCredentials } from "@/lib/authorize";
import { issueLoginTicket } from "@/lib/security/grants";
import { LOGIN_ACCOUNT_RULE, LOGIN_IP_RULE, checkLoginPassword, loginAccountKey, loginIpKey } from "@/lib/security/loginPassword";
import { issueResetToken, resetPasswordWithToken } from "@/lib/security/passwordReset";
import { recordFailure } from "@/lib/security/rateLimit";
import { generateRecoveryCodes } from "@/lib/security/recovery";
import { beginTotpSetup, codeForStep, confirmTotpSetup, TOTP_PERIOD } from "@/lib/security/totp";
import { POST as methodsPost } from "@/app/api/login/methods/route";
import { POST as verifyPost } from "@/app/api/login/verify/route";
import { cleanupTestRows, createTestUser, freshIp, trackLimiterKey, uniqueTag } from "./helpers/db";

const nowStep = () => Math.floor(Date.now() / 1000 / TOTP_PERIOD);

async function userWithTotp() {
  const made = await createTestUser();
  const setup = await beginTotpSetup(made.user.id, made.user.email);
  await confirmTotpSetup(made.user.id, codeForStep(setup.secret, nowStep()));
  return { ...made, secret: setup.secret };
}

function jsonRequest(body: unknown, ip: string) {
  return new Request("http://x/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!TEST_DB_AVAILABLE)("login with a second step (database)", () => {
  afterAll(cleanupTestRows);

  it("a user with no second factor logs in exactly as before", async () => {
    const { user, password } = await createTestUser();
    const result = await authorizeCredentials({ emailOrUsername: user.username, password }, { ip: freshIp() });
    expect(result?.id).toBe(user.id);
    expect(result?.sv).toBe(0);
  });

  it("a wrong password and an unknown account both just return null", async () => {
    const { user } = await createTestUser();
    expect(await authorizeCredentials({ emailOrUsername: user.username, password: "nope nope nope" }, { ip: freshIp() })).toBeNull();
    const unknown = uniqueTag();
    trackLimiterKey(loginAccountKey(unknown));
    expect(await authorizeCredentials({ emailOrUsername: unknown, password: "whatever123" }, { ip: freshIp() })).toBeNull();
  });

  it("with a second factor, the password alone is not enough", async () => {
    const { user, password } = await userWithTotp();
    await expect(authorizeCredentials({ emailOrUsername: user.username, password }, { ip: freshIp() })).rejects.toThrow("SECOND_STEP_REQUIRED");
    await expect(
      authorizeCredentials({ emailOrUsername: user.username, password, ticket: "not-a-real-ticket" }, { ip: freshIp() })
    ).rejects.toThrow("SECOND_STEP_REQUIRED");
    // a wrong password still gives the generic result, not the second step prompt
    expect(await authorizeCredentials({ emailOrUsername: user.username, password: "wrong wrong wrong" }, { ip: freshIp() })).toBeNull();
  });

  it("a valid ticket signs in once and only once", async () => {
    const { user, password } = await userWithTotp();
    const ticket = await issueLoginTicket(user.id);
    const first = await authorizeCredentials({ emailOrUsername: user.username, password, ticket }, { ip: freshIp() });
    expect(first?.id).toBe(user.id);
    await expect(
      authorizeCredentials({ emailOrUsername: user.username, password, ticket }, { ip: freshIp() })
    ).rejects.toThrow("SECOND_STEP_REQUIRED");
  });

  it("a ticket still needs the password", async () => {
    const { user } = await userWithTotp();
    const ticket = await issueLoginTicket(user.id);
    expect(
      await authorizeCredentials({ emailOrUsername: user.username, password: "wrong wrong wrong", ticket }, { ip: freshIp() })
    ).toBeNull();
  });

  it("user A's ticket cannot sign in as user B", async () => {
    const a = await userWithTotp();
    const b = await userWithTotp();
    const ticketA = await issueLoginTicket(a.user.id);
    await expect(
      authorizeCredentials({ emailOrUsername: b.user.username, password: b.password, ticket: ticketA }, { ip: freshIp() })
    ).rejects.toThrow("SECOND_STEP_REQUIRED");
  });

  it("an expired ticket fails", async () => {
    const { user, password } = await userWithTotp();
    const ticket = await issueLoginTicket(user.id);
    await prisma.authChallenge.updateMany({ where: { userId: user.id, purpose: "LOGIN_TICKET" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(
      authorizeCredentials({ emailOrUsername: user.username, password, ticket }, { ip: freshIp() })
    ).rejects.toThrow("SECOND_STEP_REQUIRED");
  });

  it("a password reset does not skip the second step and does not touch the factors", async () => {
    const { user, secret } = await userWithTotp();
    await generateRecoveryCodes(user.id);
    const totpBefore = await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    const recoveryBefore = await prisma.recoveryCode.findMany({ where: { userId: user.id }, orderBy: { codeHash: "asc" } });

    const raw = await issueResetToken(user.id);
    expect(await resetPasswordWithToken(raw, "a new passphrase here")).not.toBeNull();

    // New password is right, the second step is still demanded.
    await expect(
      authorizeCredentials({ emailOrUsername: user.username, password: "a new passphrase here" }, { ip: freshIp() })
    ).rejects.toThrow("SECOND_STEP_REQUIRED");

    const totpAfter = await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } });
    expect(totpAfter.secretEnc).toBe(totpBefore.secretEnc);
    expect(totpAfter.enabledAt).toEqual(totpBefore.enabledAt);
    expect(totpAfter.lastUsedStep).toBe(totpBefore.lastUsedStep);
    const recoveryAfter = await prisma.recoveryCode.findMany({ where: { userId: user.id }, orderBy: { codeHash: "asc" } });
    expect(recoveryAfter.map((r) => [r.codeHash, r.usedAt])).toEqual(recoveryBefore.map((r) => [r.codeHash, r.usedAt]));

    // And the full path still works: second step, then ticket.
    const ticket = await issueLoginTicket(user.id);
    const ok = await authorizeCredentials({ emailOrUsername: user.username, password: "a new passphrase here", ticket }, { ip: freshIp() });
    expect(ok?.id).toBe(user.id);
    void secret;
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("login routes (database)", () => {
  afterAll(cleanupTestRows);

  it("a wrong password and a wrong second step give the same message", async () => {
    const { user, password } = await userWithTotp();
    const ip = freshIp();
    const wrongPassword = await verifyPost(jsonRequest({ emailOrUsername: user.username, password: "wrong wrong wrong", method: "totp", code: "000000" }, ip));
    const wrongCode = await verifyPost(jsonRequest({ emailOrUsername: user.username, password, method: "totp", code: "000000" }, ip));
    expect(wrongPassword.status).toBe(401);
    expect(wrongCode.status).toBe(401);
    expect(await wrongPassword.json()).toEqual(await wrongCode.json());
  });

  it("a correct password and code returns a ticket that signs in", async () => {
    const { user, password, secret } = await userWithTotp();
    const ip = freshIp();
    const res = await verifyPost(
      jsonRequest({ emailOrUsername: user.username, password, method: "totp", code: codeForStep(secret, nowStep() + 1) }, ip)
    );
    expect(res.status).toBe(200);
    const { ticket } = await res.json();
    const result = await authorizeCredentials({ emailOrUsername: user.username, password, ticket }, { ip });
    expect(result?.id).toBe(user.id);
  });

  it("lists methods only after a correct password", async () => {
    const { user, password } = await userWithTotp();
    const ip = freshIp();
    const good = await methodsPost(jsonRequest({ emailOrUsername: user.username, password }, ip));
    expect(good.status).toBe(200);
    expect((await good.json()).methods).toEqual(["totp", "recovery"]);
    const bad = await methodsPost(jsonRequest({ emailOrUsername: user.username, password: "wrong wrong wrong" }, ip));
    expect(bad.status).toBe(401);
  });

  it("a user with no second factor cannot use the second step routes", async () => {
    const { user, password } = await createTestUser();
    const ip = freshIp();
    const verify = await verifyPost(jsonRequest({ emailOrUsername: user.username, password, method: "totp", code: "123456" }, ip));
    expect(verify.status).toBe(401);
    const methods = await methodsPost(jsonRequest({ emailOrUsername: user.username, password }, ip));
    expect(methods.status).toBe(401);
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("login rate limiting (database)", () => {
  afterAll(cleanupTestRows);

  it("locks an account after 10 wrong passwords for 15 minutes", async () => {
    const { user, password } = await createTestUser();
    for (let i = 0; i < LOGIN_ACCOUNT_RULE.limit; i++) {
      expect(await authorizeCredentials({ emailOrUsername: user.username, password: "wrong wrong wrong" }, { ip: freshIp() })).toBeNull();
    }
    // Even the right password is refused while locked, and from any address.
    await expect(authorizeCredentials({ emailOrUsername: user.username, password }, { ip: freshIp() })).rejects.toThrow("RATE_LIMITED");
    const row = await prisma.rateLimitCounter.findUniqueOrThrow({ where: { key: loginAccountKey(user.id) } });
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);
  }, 120000);

  it("treats an unknown name the same way, so lockouts cannot find real accounts", async () => {
    const ghost = uniqueTag();
    trackLimiterKey(loginAccountKey(ghost));
    for (let i = 0; i < LOGIN_ACCOUNT_RULE.limit; i++) {
      expect(await authorizeCredentials({ emailOrUsername: ghost, password: "whatever123" }, { ip: freshIp() })).toBeNull();
    }
    await expect(authorizeCredentials({ emailOrUsername: ghost, password: "whatever123" }, { ip: freshIp() })).rejects.toThrow("RATE_LIMITED");
  }, 120000);

  it("locks an address after 30 failures but is looser than the account limit", async () => {
    expect(LOGIN_IP_RULE.limit).toBe(30);
    expect(LOGIN_IP_RULE.limit).toBeGreaterThan(LOGIN_ACCOUNT_RULE.limit);
    const { user, password } = await createTestUser();
    const ip = freshIp();
    for (let i = 0; i < LOGIN_IP_RULE.limit; i++) await recordFailure(loginIpKey(ip), LOGIN_IP_RULE);
    expect((await checkLoginPassword(user.username, password, ip)).status).toBe("locked");
    // A different address is not affected.
    expect((await checkLoginPassword(user.username, password, freshIp())).status).toBe("ok");
  }, 120000);

  it("a successful login clears the account failure count", async () => {
    const { user, password } = await createTestUser();
    for (let i = 0; i < 3; i++) await authorizeCredentials({ emailOrUsername: user.username, password: "wrong wrong wrong" }, { ip: freshIp() });
    expect(await authorizeCredentials({ emailOrUsername: user.username, password }, { ip: freshIp() })).not.toBeNull();
    const row = await prisma.rateLimitCounter.findUnique({ where: { key: loginAccountKey(user.id) } });
    expect(row).toBeNull();
  });
});
