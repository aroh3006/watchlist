import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { limiterKey } from "@/lib/security/rateLimit";

const createdUserIds: string[] = [];
const createdLimiterKeys: string[] = [];

export function uniqueTag(): string {
  return `sectest_${randomBytes(5).toString("hex")}`;
}

export function trackLimiterKey(key: string) {
  createdLimiterKeys.push(key);
}

/** A unique client address per call, so tests never share an IP rate limit counter. */
export function freshIp(): string {
  const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}-${randomBytes(3).toString("hex")}`;
  for (const scope of ["login:ip", "second:ip", "reset-req:ip", "reset-submit:ip", "reset-validate:ip"]) {
    trackLimiterKey(limiterKey(scope, ip));
  }
  return ip;
}

/** Low bcrypt cost keeps the suite fast. Production uses cost 10. */
export async function createTestUser(password = "correct horse battery") {
  const tag = uniqueTag();
  const user = await prisma.user.create({
    data: {
      email: `${tag}@example.test`,
      username: tag,
      passwordHash: await bcrypt.hash(password, 4),
      profile: { create: { displayName: tag } },
    },
  });
  createdUserIds.push(user.id);
  for (const scope of ["login:acct", "second:acct", "confirm:acct", "totp-enable", "passkey-add"]) {
    trackLimiterKey(limiterKey(scope, user.id));
  }
  trackLimiterKey(limiterKey("login:acct", user.username));
  trackLimiterKey(limiterKey("login:acct", user.email));
  return { user, password };
}

/** Only ever deletes rows this run created. Cascades remove the user's security rows. */
export async function cleanupTestRows() {
  if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  if (createdLimiterKeys.length) await prisma.rateLimitCounter.deleteMany({ where: { key: { in: createdLimiterKeys } } });
  createdUserIds.length = 0;
  createdLimiterKeys.length = 0;
}
