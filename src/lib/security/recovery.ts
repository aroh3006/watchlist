import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { hmacHex } from "./crypto";

const CODE_COUNT = 10;
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

/** 10 random bytes (80 bits) as 16 base32 characters. */
function randomCode(): string {
  const bytes = randomBytes(10);
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < 80; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}

export function formatCode(code: string): string {
  return code.match(/.{1,4}/g)!.join("-");
}

export function normalizeCode(input: string): string {
  return input.toLowerCase().replace(/[^a-z2-7]/g, "");
}

/** Replaces any existing set. Returns the raw codes once. Only keyed hashes are stored. */
export async function generateRecoveryCodes(userId: string): Promise<string[]> {
  const raw = Array.from({ length: CODE_COUNT }, randomCode);
  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({ data: raw.map((code) => ({ userId, codeHash: hmacHex(code) })) }),
  ]);
  return raw.map(formatCode);
}

/** Marks a code used. True only the first time, so a code works once. */
export async function consumeRecoveryCode(userId: string, input: string): Promise<boolean> {
  const normalized = normalizeCode(input);
  if (normalized.length !== 16) return false;
  const result = await prisma.recoveryCode.updateMany({
    where: { userId, codeHash: hmacHex(normalized), usedAt: null },
    data: { usedAt: new Date() },
  });
  return result.count === 1;
}

export function recoveryRemaining(userId: string): Promise<number> {
  return prisma.recoveryCode.count({ where: { userId, usedAt: null } });
}

export async function hasAnyRecoveryCodes(userId: string): Promise<boolean> {
  return (await prisma.recoveryCode.count({ where: { userId } })) > 0;
}

export async function deleteRecoveryCodes(userId: string): Promise<void> {
  await prisma.recoveryCode.deleteMany({ where: { userId } });
}
