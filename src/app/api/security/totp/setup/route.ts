import { NextResponse } from "next/server";
import { encryptionConfigured } from "@/lib/security/crypto";
import { getSessionUser } from "@/lib/security/sessionUser";
import { hasFreshSecondStep } from "@/lib/security/stepUp";
import { beginTotpSetup } from "@/lib/security/totp";

/** Starts authenticator setup. Returns the QR code and the manual key. Nothing is turned on until a code confirms it. */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  // Refuses to run without the key, rather than storing a secret unencrypted.
  if (!encryptionConfigured()) {
    return NextResponse.json({ error: "Authenticator setup is not available right now." }, { status: 503 });
  }
  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  try {
    const setup = await beginTotpSetup(user.id, user.email);
    return NextResponse.json({ qr: setup.qr, secret: setup.secret });
  } catch (err) {
    if (err instanceof Error && err.message === "ALREADY_ENABLED") {
      return NextResponse.json({ error: "Authenticator app is already on." }, { status: 409 });
    }
    throw err;
  }
}
