import { NextResponse } from "next/server";
import { passkeysOffResponse } from "@/lib/security/passkeyConfig";
import { beginPasskeyAuthentication } from "@/lib/security/passkeys";
import { getSessionUser } from "@/lib/security/sessionUser";

/** Request options for proving a passkey inside a signed-in session. */
export async function POST() {
  const off = passkeysOffResponse();
  if (off) return off;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const options = await beginPasskeyAuthentication(user.id, "PASSKEY_STEPUP");
  if (!options) return NextResponse.json({ error: "No passkey on this account." }, { status: 400 });
  return NextResponse.json({ options });
}
