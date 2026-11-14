import { issueSessionPermit } from "./grants";
import { bumpSessionVersion } from "./sessionVersion";

/**
 * Run after a password change or a change to a second step. Kills every other
 * session and hands back a one-time permit so the tab that made the change
 * can keep its own session.
 */
export async function afterSecurityChange(userId: string, opts: { passwordChanged?: boolean } = {}): Promise<string> {
  await bumpSessionVersion(userId, undefined, { passwordChanged: opts.passwordChanged });
  return issueSessionPermit(userId);
}
