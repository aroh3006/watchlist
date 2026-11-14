import { clearLoginFailures, checkLoginPassword } from "@/lib/security/loginPassword";
import { hasSecondFactor } from "@/lib/security/factors";
import { consumeLoginTicket } from "@/lib/security/grants";
import { getSessionVersion } from "@/lib/security/sessionVersion";

export interface AuthorizedUser {
  id: string;
  email: string;
  name: string;
  /** Session version at sign in. Old sessions stop working when the stored version moves past this. */
  sv: number;
}

/**
 * The single place a password turns into a session, so there is no other way
 * to skip the second step. Kept out of the NextAuth options object so tests
 * can call it directly.
 *
 * Throws "RATE_LIMITED" when locked out and "SECOND_STEP_REQUIRED" when the
 * password was right but the account has a second step and no valid login
 * ticket came with it. Every other failure returns null, which NextAuth turns
 * into the same generic message.
 */
export async function authorizeCredentials(
  credentials: Record<string, string> | undefined,
  ctx: { ip: string } = { ip: "unknown" }
): Promise<AuthorizedUser | null> {
  if (!credentials?.emailOrUsername || !credentials?.password) return null;

  const result = await checkLoginPassword(credentials.emailOrUsername, credentials.password, ctx.ip);
  if (result.status === "locked") throw new Error("RATE_LIMITED");
  if (result.status === "invalid") return null;
  const user = result.user;

  if (await hasSecondFactor(user.id)) {
    const ticket = credentials.ticket;
    if (!ticket || !(await consumeLoginTicket(user.id, ticket))) throw new Error("SECOND_STEP_REQUIRED");
  }

  await clearLoginFailures(user.id);
  return { id: user.id, email: user.email, name: user.username, sv: await getSessionVersion(user.id) };
}
