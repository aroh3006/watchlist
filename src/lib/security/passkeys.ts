import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { consumeChallenge, storeChallenge } from "./challenges";
import { getWebAuthnConfig } from "./passkeyConfig";

export type PasskeyPurpose = "PASSKEY_LOGIN" | "PASSKEY_STEPUP";

export const MAX_PASSKEYS = 10;

/** Loose shape check. The library does the real verification. */
const credentialJson = z
  .object({
    id: z.string().min(1).max(1024),
    rawId: z.string().min(1).max(1024),
    type: z.literal("public-key"),
    response: z.object({}).passthrough(),
    clientExtensionResults: z.object({}).passthrough().optional(),
  })
  .passthrough();

export const registrationResponseSchema = credentialJson as unknown as z.ZodType<RegistrationResponseJSON>;
export const authenticationResponseSchema = credentialJson as unknown as z.ZodType<AuthenticationResponseJSON>;

export function countPasskeys(userId: string): Promise<number> {
  return prisma.passkeyCredential.count({ where: { userId } });
}

export async function hasPasskeys(userId: string): Promise<boolean> {
  return (await countPasskeys(userId)) > 0;
}

export function listPasskeys(userId: string) {
  return prisma.passkeyCredential.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, createdAt: true, lastUsedAt: true, backedUp: true, deviceType: true },
  });
}

/** Only ever removes a passkey that belongs to this user. */
export async function removePasskey(userId: string, id: string): Promise<boolean> {
  const result = await prisma.passkeyCredential.deleteMany({ where: { id, userId } });
  return result.count === 1;
}

const toTransports = (value: string | null) => (value ? value.split(",").filter(Boolean) : undefined);

/** Creation options for adding a passkey. The challenge is stored for this user, single use, 5 minutes. */
export async function beginPasskeyRegistration(user: { id: string; email: string; username: string }) {
  const { rpID, rpName } = getWebAuthnConfig();
  const existing = await prisma.passkeyCredential.findMany({ where: { userId: user.id }, select: { credentialId: true, transports: true } });
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.email,
    userDisplayName: user.username,
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: toTransports(c.transports) })),
    authenticatorSelection: { residentKey: "discouraged", userVerification: "required" },
  });
  await storeChallenge(user.id, "PASSKEY_REGISTER", options.challenge);
  return options;
}

export type RegistrationOutcome = "ok" | "invalid" | "limit" | "duplicate";

export async function finishPasskeyRegistration(userId: string, response: RegistrationResponseJSON, name: string): Promise<RegistrationOutcome> {
  if ((await countPasskeys(userId)) >= MAX_PASSKEYS) return "limit";
  const { rpID, origin } = getWebAuthnConfig();
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: (challenge) => consumeChallenge(userId, "PASSKEY_REGISTER", challenge),
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch {
    return "invalid";
  }
  if (!verified.verified || !verified.registrationInfo) return "invalid";
  const { credential, credentialDeviceType, credentialBackedUp } = verified.registrationInfo;
  try {
    await prisma.passkeyCredential.create({
      data: {
        userId,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey),
        counter: BigInt(credential.counter),
        transports: credential.transports?.join(",") ?? null,
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        name: name.trim().slice(0, 60) || "Passkey",
      },
    });
  } catch {
    // credentialId is unique across all users, so a repeat of another account's credential lands here too
    return "duplicate";
  }
  return "ok";
}

/** Request options for signing in or stepping up. Lists only this user's own passkeys. */
export async function beginPasskeyAuthentication(userId: string, purpose: PasskeyPurpose) {
  const { rpID } = getWebAuthnConfig();
  const creds = await prisma.passkeyCredential.findMany({ where: { userId }, select: { credentialId: true, transports: true } });
  if (creds.length === 0) return null;
  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: creds.map((c) => ({ id: c.credentialId, transports: toTransports(c.transports) })),
  });
  await storeChallenge(userId, purpose, options.challenge);
  return options;
}

/**
 * True only when the browser's answer is a valid signature from one of this
 * user's own passkeys, over a challenge this user was issued for this purpose,
 * with user verification, for our origin and RP id. The challenge is consumed
 * on the way, so it works once.
 */
export async function verifyPasskeyForUser(userId: string, purpose: PasskeyPurpose, response: AuthenticationResponseJSON): Promise<boolean> {
  const cred = await prisma.passkeyCredential.findFirst({ where: { userId, credentialId: response.id } });
  if (!cred) return false;
  const { rpID, origin } = getWebAuthnConfig();
  try {
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: (challenge) => consumeChallenge(userId, purpose, challenge),
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: cred.credentialId,
        publicKey: new Uint8Array(cred.publicKey),
        counter: Number(cred.counter),
        transports: toTransports(cred.transports) as never,
      },
    });
    if (!result.verified) return false;
    // Only ever move the counter forward. Many authenticators always send 0, which the library accepts.
    await prisma.passkeyCredential.updateMany({
      where: { id: cred.id, counter: { lte: BigInt(result.authenticationInfo.newCounter) } },
      data: { counter: BigInt(result.authenticationInfo.newCounter), lastUsedAt: new Date(), backedUp: result.authenticationInfo.credentialBackedUp },
    });
    return true;
  } catch {
    return false;
  }
}
