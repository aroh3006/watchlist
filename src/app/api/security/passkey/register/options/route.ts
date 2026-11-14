import { NextResponse } from "next/server";
import { passkeysOffResponse } from "@/lib/security/passkeyConfig";
import { beginPasskeyRegistration } from "@/lib/security/passkeys";
import { getSessionUser } from "@/lib/security/sessionUser";
import { hasFreshSecondStep } from "@/lib/security/stepUp";

/** Creation options for adding a passkey. An account that already has a second step must prove it first. */
export async function POST() {
  const off = passkeysOffResponse();
  if (off) return off;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  return NextResponse.json({ options: await beginPasskeyRegistration(user) });
}
