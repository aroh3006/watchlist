import { hasPasskeys } from "./passkeys";
import { isTotpEnabled } from "./totp";

/**
 * True when the account has any second step turned on. Enrolled passkeys count
 * even if PASSKEYS_ENABLED is later switched off, so turning the flag off can
 * never quietly drop an account to password only. Recovery codes still get
 * such an account in.
 */
export async function hasSecondFactor(userId: string): Promise<boolean> {
  const [totp, passkey] = await Promise.all([isTotpEnabled(userId), hasPasskeys(userId)]);
  return totp || passkey;
}
