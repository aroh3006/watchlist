import { clear, isLocked, limiterKey, recordFailure, type LockoutRule } from "./rateLimit";
import { consumeRecoveryCode } from "./recovery";
import { verifyPasskeyForUser } from "./passkeys";
import { passkeysEnabled } from "./passkeyConfig";
import { verifyTotpForUser } from "./totp";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";

export type SecondStepInput =
  | { method: "totp"; code: string }
  | { method: "recovery"; code: string }
  | { method: "passkey"; response: AuthenticationResponseJSON; purpose: "PASSKEY_LOGIN" | "PASSKEY_STEPUP" };

export type SecondStepResult = "ok" | "invalid" | "locked";

// Second step attempts only happen after the password was right, so these are
// tighter than the password limits.
const WINDOW_SEC = 15 * 60;
export const ACCOUNT_RULE: LockoutRule = { limit: 5, windowSec: WINDOW_SEC, lockSec: 15 * 60 };
export const IP_RULE: LockoutRule = { limit: 30, windowSec: WINDOW_SEC, lockSec: 15 * 60 };

export const secondStepKeys = (userId: string, ip: string) => ({
  account: limiterKey("second:acct", userId),
  ip: limiterKey("second:ip", ip),
});

/**
 * The one place a second step is checked, for login and for step-up inside a
 * session. Failures count against the account and the IP. Once either is
 * locked, even a correct code is refused until the lock ends.
 */
export async function verifySecondStep(userId: string, input: SecondStepInput, ip: string): Promise<SecondStepResult> {
  const keys = secondStepKeys(userId, ip);
  const [accountLocked, ipLocked] = await Promise.all([
    isLocked(keys.account, ACCOUNT_RULE.windowSec),
    isLocked(keys.ip, IP_RULE.windowSec),
  ]);
  if (accountLocked || ipLocked) return "locked";

  let ok = false;
  if (input.method === "totp") ok = await verifyTotpForUser(userId, input.code);
  else if (input.method === "recovery") ok = await consumeRecoveryCode(userId, input.code);
  else if (input.method === "passkey" && passkeysEnabled()) ok = await verifyPasskeyForUser(userId, input.purpose, input.response);

  if (ok) {
    await clear(keys.account);
    return "ok";
  }
  await Promise.all([recordFailure(keys.account, ACCOUNT_RULE), recordFailure(keys.ip, IP_RULE)]);
  return "invalid";
}
