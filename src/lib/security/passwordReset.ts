import { prisma } from "@/lib/prisma";
import { resetLinkMail, sendMail } from "./mail";
import { limiterKey, opportunisticCleanup, overLimit } from "./rateLimit";
import { getBaseUrl } from "./env";
import { hashPassword } from "./password";
import { bumpSessionVersion } from "./sessionVersion";
import { newSecret, sha256Hex } from "./tokens";

export const RESET_TTL_MS = 30 * 60 * 1000;

// The reset runs several queries in one interactive transaction. Prisma's
// default timeout is 5 seconds, which a slow or distant database can pass.
export const RESET_TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

/**
 * Creates a fresh single-use token and retires any older unused ones for the
 * same user in the same transaction. Returns the raw token. It exists only in
 * the email link, the database keeps the SHA-256 hash.
 */
export async function issueResetToken(userId: string): Promise<string> {
  const { raw, hash } = newSecret();
  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordResetToken.create({
      data: { userId, tokenHash: hash, expiresAt: new Date(Date.now() + RESET_TTL_MS) },
    }),
  ]);
  return raw;
}

/** The token travels in the URL fragment, which browsers never send to servers or put in Referer headers. */
export function resetLink(rawToken: string): string {
  return `${getBaseUrl()}/reset-password#t=${rawToken}`;
}

export async function isResetTokenValid(rawToken: string): Promise<boolean> {
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256Hex(rawToken) } });
  return !!row && !row.usedAt && row.expiresAt > new Date();
}

/**
 * Consumes the token and sets the new password in one transaction. Returns the
 * account email on success and null for any bad token (unknown, used or
 * expired all look the same). Never touches two-factor settings and never
 * creates a session, so a reset cannot be used to skip a second step.
 */
export async function resetPasswordWithToken(rawToken: string, newPassword: string): Promise<{ email: string } | null> {
  if (!(await isResetTokenValid(rawToken))) return null;
  const tokenHash = sha256Hex(rawToken);
  const passwordHash = await hashPassword(newPassword);

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return null;

    const row = await tx.passwordResetToken.findUniqueOrThrow({
      where: { tokenHash },
      include: { user: { select: { id: true, email: true } } },
    });
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
    await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: new Date() } });
    await bumpSessionVersion(row.userId, tx, { passwordChanged: true });
    return { email: row.user.email };
  }, RESET_TX_OPTIONS);
}

/**
 * Everything that depends on whether the account exists: the rate limits, the
 * lookup, the token and the email. The route runs this after the response is
 * already on its way, so how long it takes can never show up in the response
 * time. Rate limits key off the hashed email whether or not it is real.
 */
export async function processResetRequest(email: string, ip: string): Promise<void> {
  const [emailLimited, ipLimited] = await Promise.all([
    overLimit(limiterKey("reset-req:email", email), 3, 60 * 60),
    overLimit(limiterKey("reset-req:ip", ip), 10, 60 * 60),
  ]);
  if (!emailLimited && !ipLimited) {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true } });
    if (user) {
      const raw = await issueResetToken(user.id);
      await sendMail(resetLinkMail(user.email, resetLink(raw)));
    }
  }
  await opportunisticCleanup().catch(() => {});
}
