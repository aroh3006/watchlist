import { prisma } from "@/lib/prisma";
import { newSecret, sha256Hex } from "./tokens";

export type ChallengePurpose =
  | "LOGIN_TICKET"
  | "STEP_UP"
  | "SESSION_ROTATE"
  | "PASSKEY_REGISTER"
  | "PASSKEY_LOGIN"
  | "PASSKEY_STEPUP";

export const TTL_MS: Record<ChallengePurpose, number> = {
  LOGIN_TICKET: 2 * 60 * 1000,
  STEP_UP: 10 * 60 * 1000, // how long a second step stays "fresh"
  SESSION_ROTATE: 2 * 60 * 1000,
  PASSKEY_REGISTER: 5 * 60 * 1000,
  PASSKEY_LOGIN: 5 * 60 * 1000,
  PASSKEY_STEPUP: 5 * 60 * 1000,
};

/** For public values such as a WebAuthn challenge. Stored as given. */
export async function storeChallenge(userId: string, purpose: ChallengePurpose, value: string): Promise<void> {
  await prisma.authChallenge.create({
    data: { userId, purpose, value, expiresAt: new Date(Date.now() + TTL_MS[purpose]) },
  });
}

/** For bearer secrets. Returns the raw value once. Only the hash is stored. */
export async function issueSecretChallenge(userId: string, purpose: ChallengePurpose): Promise<string> {
  const { raw, hash } = newSecret();
  await storeChallenge(userId, purpose, hash);
  return raw;
}

/**
 * Atomically marks a stored value used. True only for the first caller, only
 * for the right user and purpose, and only before it expires. This is what
 * makes challenges, tickets and permits single use.
 */
export async function consumeChallenge(userId: string, purpose: ChallengePurpose, value: string): Promise<boolean> {
  const result = await prisma.authChallenge.updateMany({
    where: { userId, purpose, value, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  return result.count === 1;
}

export function consumeSecretChallenge(userId: string, purpose: ChallengePurpose, raw: string): Promise<boolean> {
  return consumeChallenge(userId, purpose, sha256Hex(raw));
}

/** Valid and unexpired, but not consumed. Used for the step-up grant, which covers several actions in its window. */
export async function checkSecretChallenge(userId: string, purpose: ChallengePurpose, raw: string): Promise<boolean> {
  const row = await prisma.authChallenge.findUnique({ where: { purpose_value: { purpose, value: sha256Hex(raw) } } });
  return !!row && row.userId === userId && !row.usedAt && row.expiresAt > new Date();
}

export async function deleteChallenges(userId: string, purposes: ChallengePurpose[]): Promise<void> {
  await prisma.authChallenge.deleteMany({ where: { userId, purpose: { in: purposes } } });
}
