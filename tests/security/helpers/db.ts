import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";

const createdUserIds: string[] = [];
const createdLimiterKeys: string[] = [];

export function uniqueTag(): string {
  return `sectest_${randomBytes(5).toString("hex")}`;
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
  return { user, password };
}

export function trackLimiterKey(key: string) {
  createdLimiterKeys.push(key);
}

/** Only ever deletes rows this run created. Cascades remove the user's security rows. */
export async function cleanupTestRows() {
  if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  if (createdLimiterKeys.length) await prisma.rateLimitCounter.deleteMany({ where: { key: { in: createdLimiterKeys } } });
  createdUserIds.length = 0;
  createdLimiterKeys.length = 0;
}
