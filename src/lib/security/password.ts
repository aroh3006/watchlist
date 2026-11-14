import bcrypt from "bcryptjs";
import { z } from "zod";

/** Same cost the app has always used for password hashes. */
export const BCRYPT_COST = 10;

export const PASSWORD_MAX_BYTES = 72;

/**
 * One rule for choosing a new password (register, reset, change). The login
 * path must not use this: people who registered before the max existed can
 * still have longer passwords, and bcrypt only ever looked at the first 72
 * bytes of them, so logging in with the full string keeps working.
 */
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine((value) => Buffer.byteLength(value, "utf8") <= PASSWORD_MAX_BYTES, {
    message: "Password is too long. Use at most 72 bytes.",
  });

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

let dummyHash: string | null = null;

/**
 * Compares against a real hash when there is one. For an unknown user it
 * spends the same bcrypt time against a throwaway hash, so how long a login
 * takes does not reveal whether the account exists.
 */
export async function verifyPasswordOrDummy(password: string, hash: string | null): Promise<boolean> {
  if (hash) return bcrypt.compare(password, hash);
  dummyHash ??= await bcrypt.hash("dummy-password-for-timing", BCRYPT_COST);
  await bcrypt.compare(password, dummyHash);
  return false;
}
