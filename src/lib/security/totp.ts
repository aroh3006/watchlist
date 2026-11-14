import * as OTPAuth from "otpauth";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "./crypto";

// Standard settings so Google Authenticator, Authy and 1Password all work.
export const TOTP_PERIOD = 30;
const ISSUER = "Watchlist";

function buildTotp(secretBase32: string, label: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer: ISSUER,
    label,
    algorithm: "SHA1",
    digits: 6,
    period: TOTP_PERIOD,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

export function generateSecretBase32(): string {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

export function otpauthUri(secretBase32: string, label: string): string {
  return buildTotp(secretBase32, label).toString();
}

export function qrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, { margin: 1, width: 220 });
}

/**
 * Returns the time step a code matches, or null. One step of clock drift is
 * accepted either side. The caller decides whether that step is new enough.
 */
export function matchTotpStep(secretBase32: string, code: string, timestamp = Date.now()): number | null {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const delta = buildTotp(secretBase32, "x").validate({ token: clean, timestamp, window: 1 });
  if (delta === null) return null;
  return Math.floor(timestamp / 1000 / TOTP_PERIOD) + delta;
}

/** For tests and nothing else. */
export function codeForStep(secretBase32: string, step: number): string {
  return buildTotp(secretBase32, "x").generate({ timestamp: step * TOTP_PERIOD * 1000 });
}

export async function isTotpEnabled(userId: string): Promise<boolean> {
  const row = await prisma.totpCredential.findUnique({ where: { userId }, select: { enabledAt: true } });
  return !!row?.enabledAt;
}

/** Starts (or restarts) setup. Refuses if it is already on. The new secret is not active until a code confirms it. */
export async function beginTotpSetup(userId: string, label: string) {
  const existing = await prisma.totpCredential.findUnique({ where: { userId }, select: { enabledAt: true } });
  if (existing?.enabledAt) throw new Error("ALREADY_ENABLED");
  const secret = generateSecretBase32();
  const secretEnc = encryptSecret(secret, userId);
  await prisma.totpCredential.upsert({
    where: { userId },
    create: { userId, secretEnc },
    update: { secretEnc },
  });
  const uri = otpauthUri(secret, label);
  return { secret, uri, qr: await qrDataUrl(uri) };
}

/** Turns TOTP on only if the code matches the pending secret. A wrong code changes nothing. */
export async function confirmTotpSetup(userId: string, code: string): Promise<boolean> {
  const row = await prisma.totpCredential.findUnique({ where: { userId } });
  if (!row || row.enabledAt) return false;
  const step = matchTotpStep(decryptSecret(row.secretEnc, userId), code);
  if (step === null) return false;
  const updated = await prisma.totpCredential.updateMany({
    where: { userId, enabledAt: null },
    data: { enabledAt: new Date(), lastUsedStep: step },
  });
  return updated.count === 1;
}

/**
 * Checks a code for an enabled account. A step can only be used once: the
 * stored last-used step has to move strictly forward, and that update is atomic,
 * so the same code (or an older one) fails the second time.
 */
export async function verifyTotpForUser(userId: string, code: string): Promise<boolean> {
  const row = await prisma.totpCredential.findUnique({ where: { userId } });
  if (!row?.enabledAt) return false;
  const step = matchTotpStep(decryptSecret(row.secretEnc, userId), code);
  if (step === null) return false;
  const claimed = await prisma.totpCredential.updateMany({
    where: { userId, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] },
    data: { lastUsedStep: step },
  });
  return claimed.count === 1;
}

export async function removeTotp(userId: string): Promise<void> {
  await prisma.totpCredential.deleteMany({ where: { userId } });
}
