import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export interface SessionUser {
  id: string;
  email: string;
  username: string;
}

/**
 * The signed-in user for security actions. The id comes from the session and
 * from nowhere else, no security route reads a user id out of the request.
 * Returns null when there is no valid session (including a revoked one).
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions);
  const id = session?.user?.id;
  if (!id) return null;
  return prisma.user.findUnique({ where: { id }, select: { id: true, email: true, username: true } });
}
