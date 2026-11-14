import { NextResponse } from "next/server";

/**
 * Passkeys are off unless PASSKEYS_ENABLED is exactly "true" or "1". When off,
 * the UI shows nothing and every passkey route answers 404.
 */
export function passkeysEnabled(): boolean {
  const v = (process.env.PASSKEYS_ENABLED ?? "").trim().toLowerCase();
  return v === "true" || v === "1";
}

export function passkeysOffResponse(): NextResponse | null {
  return passkeysEnabled() ? null : NextResponse.json({ error: "Not found." }, { status: 404 });
}

export interface WebAuthnConfig {
  rpID: string;
  origin: string;
  rpName: string;
}

/**
 * The relying party id and the allowed origin. Both come from the environment,
 * never from the request and never from code. A passkey is bound to the RP id.
 * If the site moves to another domain, existing passkeys stop working there.
 * WEBAUTHN_RP_ID and WEBAUTHN_ORIGIN win. Otherwise both are read from NEXTAUTH_URL.
 */
export function getWebAuthnConfig(): WebAuthnConfig {
  const base = process.env.NEXTAUTH_URL;
  let rpID = process.env.WEBAUTHN_RP_ID?.trim();
  let origin = process.env.WEBAUTHN_ORIGIN?.trim();
  if ((!rpID || !origin) && base) {
    const u = new URL(base);
    rpID = rpID || u.hostname;
    origin = origin || u.origin;
  }
  if (!rpID || !origin) throw new Error("WEBAUTHN_RP_ID and WEBAUTHN_ORIGIN (or NEXTAUTH_URL) must be set");
  return { rpID, origin: origin.replace(/\/+$/, ""), rpName: process.env.WEBAUTHN_RP_NAME?.trim() || "Watchlist" };
}
