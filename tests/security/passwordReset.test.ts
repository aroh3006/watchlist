import { TEST_DB_AVAILABLE } from "./helpers/testEnv";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { authorizeCredentials } from "@/lib/authorize";
import { passwordSchema } from "@/lib/security/password";
import { isResetTokenValid, issueResetToken, processResetRequest, resetLink, resetPasswordWithToken } from "@/lib/security/passwordReset";
import { getSessionVersion } from "@/lib/security/sessionVersion";
import { clear, hit, limiterKey, lock, peek } from "@/lib/security/rateLimit";
import { sha256Hex } from "@/lib/security/tokens";
import { POST as forgotPost } from "@/app/api/password/forgot/route";
import { POST as resetPost } from "@/app/api/password/reset/route";
import { POST as registerPost } from "@/app/api/register/route";
import { cleanupTestRows, createTestUser, freshIp, trackLimiterKey, uniqueTag } from "./helpers/db";

const NEW_PASSWORD = "a brand new passphrase";

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("password rules", () => {
  it("accepts 8 characters and rejects 7", () => {
    expect(passwordSchema.safeParse("12345678").success).toBe(true);
    expect(passwordSchema.safeParse("1234567").success).toBe(false);
  });

  it("counts bytes, not characters, for the 72 byte maximum", () => {
    expect(passwordSchema.safeParse("a".repeat(72)).success).toBe(true);
    expect(passwordSchema.safeParse("a".repeat(73)).success).toBe(false);
    // 19 four-byte emoji is 19 characters but 76 bytes
    expect(passwordSchema.safeParse("😀".repeat(19)).success).toBe(false);
    expect(passwordSchema.safeParse("😀".repeat(18)).success).toBe(true);
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("forgot and reset password (database)", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterAll(cleanupTestRows);

  it("stores only a hash of the token", async () => {
    const { user } = await createTestUser();
    const raw = await issueResetToken(user.id);
    const rows = await prisma.passwordResetToken.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(sha256Hex(raw));
    expect(rows[0].tokenHash).not.toBe(raw);
    expect(JSON.stringify(rows[0])).not.toContain(raw);
  });

  it("builds the link from NEXTAUTH_URL and puts the token in the fragment", async () => {
    const raw = "abc123token";
    const link = resetLink(raw);
    expect(link.startsWith(process.env.NEXTAUTH_URL!.replace(/\/+$/, ""))).toBe(true);
    expect(link).toContain("/reset-password#t=abc123token");
    expect(link).not.toContain("?");
  });

  it("rejects an expired token", async () => {
    const { user } = await createTestUser();
    const raw = await issueResetToken(user.id);
    await prisma.passwordResetToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await isResetTokenValid(raw)).toBe(false);
    expect(await resetPasswordWithToken(raw, NEW_PASSWORD)).toBeNull();
  });

  it("rejects a token that was already used", async () => {
    const { user } = await createTestUser();
    const raw = await issueResetToken(user.id);
    expect(await resetPasswordWithToken(raw, NEW_PASSWORD)).not.toBeNull();
    expect(await resetPasswordWithToken(raw, "another passphrase")).toBeNull();
  });

  it("a second request invalidates the first token", async () => {
    const { user } = await createTestUser();
    const first = await issueResetToken(user.id);
    const second = await issueResetToken(user.id);
    expect(await isResetTokenValid(first)).toBe(false);
    expect(await isResetTokenValid(second)).toBe(true);
    expect(await resetPasswordWithToken(first, NEW_PASSWORD)).toBeNull();
  });

  it("the new password works, the old one does not, and old sessions die", async () => {
    const { user, password: oldPassword } = await createTestUser();

    const before = await authorizeCredentials({ emailOrUsername: user.email, password: oldPassword }, { ip: freshIp() });
    expect(before?.id).toBe(user.id);

    const jwt = authOptions.callbacks!.jwt!;
    const liveToken = { id: user.id, sv: before!.sv };
    const legacyToken = { id: user.id }; // issued before session versions existed
    expect(((await jwt({ token: liveToken } as never)) as { id?: string }).id).toBe(user.id);
    expect(((await jwt({ token: legacyToken } as never)) as { id?: string }).id).toBe(user.id);

    const raw = await issueResetToken(user.id);
    expect(await resetPasswordWithToken(raw, NEW_PASSWORD)).toEqual({ email: user.email });

    expect(await authorizeCredentials({ emailOrUsername: user.email, password: oldPassword }, { ip: freshIp() })).toBeNull();
    const after = await authorizeCredentials({ emailOrUsername: user.email, password: NEW_PASSWORD }, { ip: freshIp() });
    expect(after?.id).toBe(user.id);
    expect(await getSessionVersion(user.id)).toBe(1);

    expect(((await jwt({ token: liveToken } as never)) as { id?: string }).id).toBeUndefined();
    expect(((await jwt({ token: legacyToken } as never)) as { id?: string }).id).toBeUndefined();
    expect(((await jwt({ token: { id: user.id, sv: after!.sv } } as never)) as { id?: string }).id).toBe(user.id);
  });

  it("an unknown email gets the same response and the same response time as a known one", async () => {
    const { user } = await createTestUser();
    const unknownEmail = `${uniqueTag()}@example.test`;
    trackLimiterKey(limiterKey("reset-req:ip", "203.0.113.11"));
    trackLimiterKey(limiterKey("reset-req:ip", "203.0.113.12"));
    trackLimiterKey(limiterKey("reset-req:email", user.email));
    trackLimiterKey(limiterKey("reset-req:email", unknownEmail));

    const t1 = Date.now();
    const known = await forgotPost(jsonRequest("http://x/api/password/forgot", { email: user.email }, { "x-forwarded-for": "203.0.113.11" }));
    const knownMs = Date.now() - t1;
    const t2 = Date.now();
    const unknown = await forgotPost(jsonRequest("http://x/api/password/forgot", { email: unknownEmail }, { "x-forwarded-for": "203.0.113.12" }));
    const unknownMs = Date.now() - t2;

    expect(known.status).toBe(unknown.status);
    expect(await known.json()).toEqual(await unknown.json());
    // The work that differs runs in the background, so timing cannot tell them apart.
    expect(Math.abs(knownMs - unknownMs)).toBeLessThan(150);

    // The background work for the real account does finish and create exactly one token.
    for (let i = 0; i < 40 && (await prisma.passwordResetToken.count({ where: { userId: user.id } })) === 0; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(await prisma.passwordResetToken.count({ where: { userId: user.id } })).toBe(1);
  });

  it("processResetRequest issues a token only for a real account", async () => {
    const { user } = await createTestUser();
    const unknownEmail = `${uniqueTag()}@example.test`;
    const ip = "203.0.113.13";
    trackLimiterKey(limiterKey("reset-req:ip", ip));
    trackLimiterKey(limiterKey("reset-req:email", user.email));
    trackLimiterKey(limiterKey("reset-req:email", unknownEmail));
    await processResetRequest(unknownEmail, ip);
    await processResetRequest(user.email, ip);
    expect(await prisma.passwordResetToken.count({ where: { userId: user.id } })).toBe(1);
  });

  it("stops issuing tokens once the per-email limit is reached", async () => {
    const { user } = await createTestUser();
    const ip = "203.0.113.20";
    trackLimiterKey(limiterKey("reset-req:ip", ip));
    trackLimiterKey(limiterKey("reset-req:email", user.email));
    for (let i = 0; i < 5; i++) await processResetRequest(user.email, ip);
    // 3 requests per hour per email, the rest are silently dropped
    expect(await prisma.passwordResetToken.count({ where: { userId: user.id } })).toBe(3);
  });

  it("expired, used and invalid tokens all show the same error", async () => {
    const { user } = await createTestUser();
    const ip = "203.0.113.30";
    trackLimiterKey(limiterKey("reset-submit:ip", ip));

    const expired = await issueResetToken(user.id);
    await prisma.passwordResetToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const used = await issueResetToken(user.id);
    await resetPasswordWithToken(used, NEW_PASSWORD);
    const bogus = "x".repeat(43);

    const results = [];
    for (const token of [expired, used, bogus]) {
      trackLimiterKey(limiterKey("reset-submit:token", token));
      const res = await resetPost(
        jsonRequest("http://x/api/password/reset", { token, password: "another passphrase", confirmPassword: "another passphrase" }, { "x-forwarded-for": ip })
      );
      results.push({ status: res.status, body: await res.json() });
    }
    expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(results[0].status).toBe(400);
  });

  it("requires the two passwords to match and follows the password rules", async () => {
    const { user } = await createTestUser();
    const raw = await issueResetToken(user.id);
    const ip = "203.0.113.40";
    trackLimiterKey(limiterKey("reset-submit:ip", ip));
    trackLimiterKey(limiterKey("reset-submit:token", raw));
    const mismatch = await resetPost(jsonRequest("http://x/api/password/reset", { token: raw, password: NEW_PASSWORD, confirmPassword: "different one" }, { "x-forwarded-for": ip }));
    expect(mismatch.status).toBe(400);
    const tooLong = await resetPost(jsonRequest("http://x/api/password/reset", { token: raw, password: "a".repeat(73), confirmPassword: "a".repeat(73) }, { "x-forwarded-for": ip }));
    expect(tooLong.status).toBe(400);
    expect(await isResetTokenValid(raw)).toBe(true);
  });

  it("registration uses the shared password rule", async () => {
    const res = await registerPost(
      jsonRequest("http://x/api/register", { email: `${uniqueTag()}@example.test`, username: uniqueTag().slice(0, 20), password: "a".repeat(73) })
    );
    expect(res.status).toBe(400);
  });

  it("an existing user with a longer-than-72-byte password can still log in", async () => {
    const longPassword = "L".repeat(100);
    const { user } = await createTestUser();
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(longPassword, 4) } });
    const result = await authorizeCredentials({ emailOrUsername: user.username, password: longPassword }, { ip: freshIp() });
    expect(result?.id).toBe(user.id);
  });
});

describe.skipIf(!TEST_DB_AVAILABLE)("rate limiter (database)", () => {
  afterAll(cleanupTestRows);

  it("counts, resets after the window, locks and clears", async () => {
    const key = limiterKey("test", uniqueTag());
    trackLimiterKey(key);
    expect((await hit(key, 60)).count).toBe(1);
    expect((await hit(key, 60)).count).toBe(2);
    expect((await peek(key, 60)).count).toBe(2);

    await lock(key, 60);
    expect((await peek(key, 60)).locked).toBe(true);

    await clear(key);
    expect((await peek(key, 60)).locked).toBe(false);

    const key2 = limiterKey("test", uniqueTag());
    trackLimiterKey(key2);
    await hit(key2, 1);
    await hit(key2, 1);
    await new Promise((r) => setTimeout(r, 1200));
    expect((await hit(key2, 1)).count).toBe(1);
  });

  it("counts concurrent hits without losing any", async () => {
    const key = limiterKey("test", uniqueTag());
    trackLimiterKey(key);
    await Promise.all(Array.from({ length: 8 }, () => hit(key, 60)));
    expect((await peek(key, 60)).count).toBe(8);
  });
});
