import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getSessionVersion } from "@/lib/security/sessionVersion";

export interface AuthorizedUser {
  id: string;
  email: string;
  name: string;
  /** Session version at sign in. Old sessions stop working when the stored version moves past this. */
  sv: number;
}

/**
 * The single place a password turns into a session. Kept out of the NextAuth
 * options object so tests can call it directly.
 */
export async function authorizeCredentials(
  credentials: Record<string, string> | undefined
): Promise<AuthorizedUser | null> {
  if (!credentials?.emailOrUsername || !credentials?.password) return null;

  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { email: credentials.emailOrUsername.toLowerCase() },
        { username: credentials.emailOrUsername },
      ],
    },
  });
  if (!user) return null;

  const valid = await bcrypt.compare(credentials.password, user.passwordHash);
  if (!valid) return null;

  return { id: user.id, email: user.email, name: user.username, sv: await getSessionVersion(user.id) };
}
