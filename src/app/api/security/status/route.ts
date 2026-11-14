import { NextResponse } from "next/server";
import { encryptionConfigured } from "@/lib/security/crypto";
import { hasFreshSecondStep } from "@/lib/security/stepUp";
import { hasSecondFactor } from "@/lib/security/factors";
import { recoveryRemaining } from "@/lib/security/recovery";
import { getSessionUser } from "@/lib/security/sessionUser";
import { passkeysEnabled } from "@/lib/security/passkeyConfig";
import { listPasskeys } from "@/lib/security/passkeys";
import { isTotpEnabled } from "@/lib/security/totp";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const [totpEnabled, twoFactorEnabled, remaining, stepUpFresh, passkeys] = await Promise.all([
    isTotpEnabled(user.id),
    hasSecondFactor(user.id),
    recoveryRemaining(user.id),
    hasFreshSecondStep(user.id),
    passkeysEnabled() ? listPasskeys(user.id) : Promise.resolve([]),
  ]);
  return NextResponse.json({
    twoFactorEnabled,
    totpEnabled,
    recoveryRemaining: remaining,
    stepUpFresh,
    totpAvailable: encryptionConfigured(),
    passkeysAvailable: passkeysEnabled(),
    passkeys,
  });
}
