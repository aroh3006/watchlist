import { prisma } from "@/lib/prisma";

type Db = Pick<typeof prisma, "securitySettings">;

/** A missing row means version 0, so accounts that never opted into anything keep their sessions. */
export async function getSessionVersion(userId: string): Promise<number> {
  const row = await prisma.securitySettings.findUnique({ where: { userId }, select: { sessionVersion: true } });
  return row?.sessionVersion ?? 0;
}

/** Invalidates every JWT issued before this call. */
export async function bumpSessionVersion(
  userId: string,
  db: Db = prisma,
  extra: { passwordChanged?: boolean } = {}
): Promise<number> {
  const now = new Date();
  const row = await db.securitySettings.upsert({
    where: { userId },
    create: { userId, sessionVersion: 1, passwordChangedAt: extra.passwordChanged ? now : null },
    update: {
      sessionVersion: { increment: 1 },
      ...(extra.passwordChanged ? { passwordChangedAt: now } : {}),
    },
    select: { sessionVersion: true },
  });
  return row.sessionVersion;
}
