import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "crypto";

/**
 * Key for encrypting TOTP secrets. 32 random bytes, base64, from the
 * environment. Anything that needs it calls this and fails closed when it is
 * missing or the wrong size.
 */
export function getEncryptionKey(): Buffer {
  const raw = process.env.SECURITY_ENCRYPTION_KEY;
  if (!raw) throw new Error("SECURITY_ENCRYPTION_KEY is not set");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("SECURITY_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return key;
}

export function encryptionConfigured(): boolean {
  try {
    getEncryptionKey();
    return true;
  } catch {
    return false;
  }
}

/** AES-256-GCM. The aad (the user id) ties the ciphertext to one user, so a copied row does not decrypt for someone else. */
export function encryptSecret(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), ciphertext.toString("base64"), tag.toString("base64")].join(":");
}

export function decryptSecret(encoded: string, aad: string): string {
  const [version, iv, ciphertext, tag] = encoded.split(":");
  if (version !== "v1" || !iv || !ciphertext || !tag) throw new Error("Unsupported secret format");
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}

/** Keyed hash for recovery codes, so a copy of the database alone cannot be used to guess them offline. */
export function hmacHex(value: string): string {
  const key = Buffer.from(hkdfSync("sha256", getEncryptionKey(), Buffer.alloc(0), "watchlist-recovery-codes", 32));
  return createHmac("sha256", key).update(value).digest("hex");
}
