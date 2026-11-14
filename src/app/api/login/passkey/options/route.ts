import { NextResponse } from "next/server";
import { z } from "zod";
import { checkLoginPassword } from "@/lib/security/loginPassword";
import { passkeysOffResponse } from "@/lib/security/passkeyConfig";
import { beginPasskeyAuthentication } from "@/lib/security/passkeys";
import { clientIp } from "@/lib/security/rateLimit";
import { LOGIN_FAILED_MESSAGE, TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ emailOrUsername: z.string().min(1).max(254), password: z.string().min(1).max(1000) });

/**
 * Starts a passkey sign in. Needs the right password first. Returns request
 * options that list only this account's own passkeys, with a single use
 * challenge tied to this account.
 */
export async function POST(req: Request) {
  const off = passkeysOffResponse();
  if (off) return off;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  const result = await checkLoginPassword(parsed.data.emailOrUsername, parsed.data.password, clientIp(req.headers));
  if (result.status === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  const options = await beginPasskeyAuthentication(result.user.id, "PASSKEY_LOGIN");
  if (!options) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  return NextResponse.json({ options });
}
