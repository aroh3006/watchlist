import { isTotpEnabled } from "./totp";

/** True when the account has any second step turned on. Passkeys are added to this check in Part 3. */
export async function hasSecondFactor(userId: string): Promise<boolean> {
  return isTotpEnabled(userId);
}
