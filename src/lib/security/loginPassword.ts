import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { verifyPasswordOrDummy } from "./password";
import { clear, isLocked, limiterKey, recordFailure, type LockoutRule } from "./rateLimit";

// Password guessing limits. Per IP is looser than per account because shared
// Wi-Fi puts many real people behind one address.
const WINDOW_SEC = 15 * 60;
export const LOGIN_ACCOUNT_RULE: LockoutRule = { limit: 10, windowSec: WINDOW_SEC, lockSec: 15 * 60 };
export const LOGIN_IP_RULE: LockoutRule = { limit: 30, windowSec: WINDOW_SEC, lockSec: 15 * 60 };
export const CONFIRM_RULE: LockoutRule = { limit: 5, windowSec: WINDOW_SEC, lockSec: 15 * 60 };

export type LoginPasswordResult = { status: "ok"; user: User } | { status: "invalid" } | { status: "locked" };

/**
 * Account limits key on the user id when the account exists and on the typed
 * name when it does not, so an unknown name locks after the same number of
 * tries as a real one and the lockout cannot be used to find real accounts.
 */
export const loginAccountKey = (subject: string) => limiterKey("login:acct", subject);
export const loginIpKey = (ip: string) => limiterKey("login:ip", ip);

export async function checkLoginPassword(identifier: string, password: string, ip: string): Promise<LoginPasswordResult> {
  const user = await prisma.user.findFirst({
    where: { OR: [{ email: identifier.toLowerCase() }, { username: identifier }] },
  });
  const accountKey = loginAccountKey(user?.id ?? identifier);
  const ipKey = loginIpKey(ip);

  const [accountLocked, ipLocked] = await Promise.all([
    isLocked(accountKey, LOGIN_ACCOUNT_RULE.windowSec),
    isLocked(ipKey, LOGIN_IP_RULE.windowSec),
  ]);
  if (accountLocked || ipLocked) return { status: "locked" };

  // Spends the same bcrypt time for an unknown user, so timing does not reveal accounts.
  const valid = await verifyPasswordOrDummy(password, user?.passwordHash ?? null);
  if (!user || !valid) {
    await Promise.all([recordFailure(accountKey, LOGIN_ACCOUNT_RULE), recordFailure(ipKey, LOGIN_IP_RULE)]);
    return { status: "invalid" };
  }
  return { status: "ok", user };
}

export function clearLoginFailures(userId: string): Promise<void> {
  return clear(loginAccountKey(userId));
}

/** Re-checks the password of someone already signed in, before a sensitive change. Has its own lockout. */
export async function confirmPassword(userId: string, password: string): Promise<"ok" | "invalid" | "locked"> {
  const key = limiterKey("confirm:acct", userId);
  if (await isLocked(key, CONFIRM_RULE.windowSec)) return "locked";
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  const valid = await verifyPasswordOrDummy(password, user?.passwordHash ?? null);
  if (!valid) {
    await recordFailure(key, CONFIRM_RULE);
    return "invalid";
  }
  await clear(key);
  return "ok";
}
