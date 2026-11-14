import { TEST_DB_AVAILABLE } from "./helpers/testEnv";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { afterSecurityChange } from "@/lib/security/accountChanges";
import { checkStepUp, issueStepUp } from "@/lib/security/grants";
import { getSessionVersion } from "@/lib/security/sessionVersion";
import { consumeRecoveryCode, generateRecoveryCodes } from "@/lib/security/recovery";
import { beginTotpSetup, codeForStep, confirmTotpSetup, TOTP_PERIOD } from "@/lib/security/totp";
import { secondStepKeys } from "@/lib/security/secondStep";
import { POST as changePasswordPost } from "@/app/api/security/password/change/route";
import { POST as enablePost } from "@/app/api/security/totp/enable/route";
import { POST as removePost } from "@/app/api/security/factors/remove/route";
import { POST as regeneratePost } from "@/app/api/security/recovery/regenerate/route";
import { POST as setupPost } from "@/app/api/security/totp/setup/route";
import { POST as stepUpPost } from "@/app/api/security/stepup/route";
import { cleanupTestRows, createTestUser, freshIp, trackLimiterKey } from "./helpers/db";

const mocks = vi.hoisted(() => ({
  session: { user: null as null | { id: string; email: string; username: string } },
  jar: {} as Record<string, string>,
}));

vi.mock("@/lib/security/sessionUser", () => ({ getSessionUser: async () => mocks.session.user }));
vi.mock("next/headers", () => ({
  cookies: () => ({ get: (name: string) => (mocks.jar[name] ? { name, value: mocks.jar[name] } : undefined) }),
}));

const nowStep = () => Math.floor(Date.now() / 1000 / TOTP_PERIOD);

function post(handler: (req: Request) => Promise<Response>, body: unknown, ip = freshIp()) {
  return handler(
    new Request("http://x/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    })
  );
}

function signInAs(user: { id: string; email: string; username: string }) {
  mocks.session.user = { id: user.id, email: user.email, username: user.username };
  for (const k of Object.keys(mocks.jar)) delete mocks.jar[k];
}

/** Sets up a user whose authenticator is already on, signed in, with recovery codes. */
async function userWithTotp() {
  const made = await createTestUser();
  const setup = await beginTotpSetup(made.user.id, made.user.email);
  await confirmTotpSetup(made.user.id, codeForStep(setup.secret, nowStep()));
  const recovery = await generateRecoveryCodes(made.user.id);
  signInAs(made.user);
  return { ...made, secret: setup.secret, recovery };
}

async function stepUpWithRecovery(userId: string, code: string) {
  const res = await post(stepUpPost, { method: "recovery", code });
  expect(res.status).toBe(200);
  const cookie = (res as unknown as { cookies: { get: (n: string) => { value: string } | undefined } }).cookies.get("wl_stepup");
  expect(cookie?.value).toBeTruthy();
  mocks.jar["wl_stepup"] = cookie!.value;
  void userId;
}

describe.skipIf(!TEST_DB_AVAILABLE)("security routes (database)", () => {
  beforeEach(() => {
    mocks.session.user = null;
    for (const k of Object.keys(mocks.jar)) delete mocks.jar[k];
  });
  afterAll(cleanupTestRows);

  it("refuses everything without a session", async () => {
    for (const handler of [changePasswordPost, enablePost, removePost, regeneratePost, setupPost, stepUpPost]) {
      const res = await post(handler, { code: "123456", password: "x", method: "totp", type: "totp", currentPassword: "x", newPassword: "yyyyyyyy", confirmPassword: "yyyyyyyy" });
      expect(res.status).toBe(401);
    }
  });

  it("user A cannot change user B's settings, whatever the request body says", async () => {
    const a = await createTestUser("alpha password one");
    const b = await createTestUser("bravo password two");
    signInAs(a.user);
    const bHashBefore = (await prisma.user.findUniqueOrThrow({ where: { id: b.user.id } })).passwordHash;

    const res = await post(changePasswordPost, {
      userId: b.user.id, // ignored, only the session decides who is acted on
      user: { id: b.user.id },
      currentPassword: "alpha password one",
      newPassword: "alpha changed it now",
      confirmPassword: "alpha changed it now",
    });
    expect(res.status).toBe(200);

    const aAfter = await prisma.user.findUniqueOrThrow({ where: { id: a.user.id } });
    const bAfter = await prisma.user.findUniqueOrThrow({ where: { id: b.user.id } });
    expect(await bcrypt.compare("alpha changed it now", aAfter.passwordHash)).toBe(true);
    expect(bAfter.passwordHash).toBe(bHashBefore);
    expect(await getSessionVersion(b.user.id)).toBe(0);
  });

  it("authenticator setup refuses to run without the encryption key", async () => {
    const { user } = await createTestUser();
    signInAs(user);
    const saved = process.env.SECURITY_ENCRYPTION_KEY;
    try {
      delete process.env.SECURITY_ENCRYPTION_KEY;
      const res = await post(setupPost, {});
      expect(res.status).toBe(503);
      expect(await prisma.totpCredential.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      process.env.SECURITY_ENCRYPTION_KEY = saved;
    }
  });

  it("setup then enable: a wrong code changes nothing, the right code turns it on and makes recovery codes", async () => {
    const { user } = await createTestUser();
    signInAs(user);
    const setup = await post(setupPost, {});
    expect(setup.status).toBe(200);
    const { secret, qr } = await setup.json();
    expect(qr.startsWith("data:image/png;base64,")).toBe(true);

    const wrong = await post(enablePost, { code: "000000" });
    expect(wrong.status).toBe(400);
    expect((await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } })).enabledAt).toBeNull();
    expect(await prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(0);
    expect(await getSessionVersion(user.id)).toBe(0);

    const right = await post(enablePost, { code: codeForStep(secret, nowStep()) });
    expect(right.status).toBe(200);
    const data = await right.json();
    expect(data.recoveryCodes).toHaveLength(10);
    expect(typeof data.permit).toBe("string");
    expect((await prisma.totpCredential.findUniqueOrThrow({ where: { userId: user.id } })).enabledAt).not.toBeNull();
    expect(await getSessionVersion(user.id)).toBe(1);
  });

  it("removing needs a fresh second step and the password, and removing the last factor turns two-factor off", async () => {
    const { user, password, recovery } = await userWithTotp();

    const noStepUp = await post(removePost, { type: "totp", password });
    expect(noStepUp.status).toBe(403);
    expect((await noStepUp.json()).needsStepUp).toBe(true);

    await stepUpWithRecovery(user.id, recovery[0]);
    const wrongPassword = await post(removePost, { type: "totp", password: "not my password" });
    expect(wrongPassword.status).toBe(400);
    expect(await prisma.totpCredential.count({ where: { userId: user.id } })).toBe(1);

    const ok = await post(removePost, { type: "totp", password });
    expect(ok.status).toBe(200);
    const data = await ok.json();
    expect(data.twoFactorEnabled).toBe(false);
    expect(await prisma.totpCredential.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(0);
    expect(await getSessionVersion(user.id)).toBe(1);
  });

  it("changing the password needs a fresh second step when the account has one", async () => {
    const { user, password, recovery } = await userWithTotp();
    const body = { currentPassword: password, newPassword: "a fresh new passphrase", confirmPassword: "a fresh new passphrase" };

    const blocked = await post(changePasswordPost, body);
    expect(blocked.status).toBe(403);

    await stepUpWithRecovery(user.id, recovery[0]);
    const ok = await post(changePasswordPost, body);
    expect(ok.status).toBe(200);
    expect(await bcrypt.compare("a fresh new passphrase", (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash)).toBe(true);
    // The grant is wiped by the change, so a second change needs a new second step.
    const again = await post(changePasswordPost, { ...body, currentPassword: "a fresh new passphrase", newPassword: "yet another passphrase", confirmPassword: "yet another passphrase" });
    expect(again.status).toBe(403);
  });

  it("an expired step-up no longer counts", async () => {
    const { user, password, recovery } = await userWithTotp();
    await stepUpWithRecovery(user.id, recovery[0]);
    await prisma.authChallenge.updateMany({ where: { userId: user.id, purpose: "STEP_UP" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await post(removePost, { type: "totp", password });
    expect(res.status).toBe(403);
  });

  it("regenerating needs the password and a fresh step, and cancels the old set", async () => {
    const { user, password, recovery } = await userWithTotp();
    expect((await post(regeneratePost, { password })).status).toBe(403);
    await stepUpWithRecovery(user.id, recovery[0]);
    expect((await post(regeneratePost, { password: "wrong wrong wrong" })).status).toBe(400);
    const res = await post(regeneratePost, { password });
    expect(res.status).toBe(200);
    const { recoveryCodes } = await res.json();
    expect(recoveryCodes).toHaveLength(10);
    expect(await consumeRecoveryCode(user.id, recovery[1])).toBe(false); // old set is dead
    expect(await consumeRecoveryCode(user.id, recoveryCodes[0])).toBe(true);
  });

  it("step-up failures lock out like login does", async () => {
    const { user } = await userWithTotp();
    const ip = freshIp();
    for (let i = 0; i < 5; i++) expect((await post(stepUpPost, { method: "totp", code: "000000" }, ip)).status).toBe(401);
    const keys = secondStepKeys(user.id, ip);
    trackLimiterKey(keys.account);
    trackLimiterKey(keys.ip);
    expect((await post(stepUpPost, { method: "totp", code: "000000" }, ip)).status).toBe(429);
  }, 60000);
});

describe.skipIf(!TEST_DB_AVAILABLE)("session versions and permits (database)", () => {
  afterAll(cleanupTestRows);

  const jwt = (token: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    authOptions.callbacks!.jwt!({ token, ...extra } as never) as Promise<{ id?: string; sv?: number }>;

  it("a stale cookie without a permit is rejected after a security change", async () => {
    const { user } = await createTestUser();
    const stale = { id: user.id, sv: 0 };
    expect((await jwt(stale)).id).toBe(user.id);
    await afterSecurityChange(user.id);
    expect((await jwt(stale)).id).toBeUndefined();
    // An update that carries no permit, or a bogus one, does not revive it either.
    expect((await jwt(stale, { trigger: "update", session: {} })).id).toBeUndefined();
    expect((await jwt(stale, { trigger: "update", session: { permit: "bogus-permit-value" } })).id).toBeUndefined();
  });

  it("the acting tab stays signed in through its permit", async () => {
    const { user } = await createTestUser();
    const actingTab = { id: user.id, sv: 0 };
    const permit = await afterSecurityChange(user.id);
    const renewed = await jwt(actingTab, { trigger: "update", session: { permit } });
    expect(renewed.id).toBe(user.id);
    expect(renewed.sv).toBe(1);
    // From then on it needs no permit.
    expect((await jwt(renewed as Record<string, unknown>)).id).toBe(user.id);
  });

  it("a permit works once only", async () => {
    const { user } = await createTestUser();
    const permit = await afterSecurityChange(user.id);
    const first = await jwt({ id: user.id, sv: 0 }, { trigger: "update", session: { permit } });
    expect(first.id).toBe(user.id);
    // A thief with an old cookie who somehow saw the permit gets nothing the second time.
    const second = await jwt({ id: user.id, sv: 0 }, { trigger: "update", session: { permit } });
    expect(second.id).toBeUndefined();
  });

  it("a permit is tied to its user and to the update call", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const permitA = await afterSecurityChange(a.user.id);
    await afterSecurityChange(b.user.id);
    expect((await jwt({ id: b.user.id, sv: 0 }, { trigger: "update", session: { permit: permitA } })).id).toBeUndefined();
    // Offered outside an update trigger, a permit does nothing.
    expect((await jwt({ id: a.user.id, sv: 0 }, { session: { permit: permitA } })).id).toBeUndefined();
  });

  it("an expired permit is rejected", async () => {
    const { user } = await createTestUser();
    const permit = await afterSecurityChange(user.id);
    await prisma.authChallenge.updateMany({ where: { userId: user.id, purpose: "SESSION_ROTATE" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await jwt({ id: user.id, sv: 0 }, { trigger: "update", session: { permit } })).id).toBeUndefined();
  });

  it("existing sessions with no version keep working until the first change", async () => {
    const { user } = await createTestUser();
    expect((await jwt({ id: user.id })).id).toBe(user.id);
    await afterSecurityChange(user.id);
    expect((await jwt({ id: user.id })).id).toBeUndefined();
  });

  it("a security change wipes step-up grants and login tickets", async () => {
    const { user } = await createTestUser();
    const grant = await issueStepUp(user.id);
    expect(await checkStepUp(user.id, grant)).toBe(true);
    await afterSecurityChange(user.id);
    expect(await checkStepUp(user.id, grant)).toBe(false);
  });
});
