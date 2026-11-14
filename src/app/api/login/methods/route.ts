import { NextResponse } from "next/server";
import { z } from "zod";
import { hasSecondFactor } from "@/lib/security/factors";
import { passkeysEnabled } from "@/lib/security/passkeyConfig";
import { hasPasskeys } from "@/lib/security/passkeys";
import { isTotpEnabled } from "@/lib/security/totp";
import { checkLoginPassword } from "@/lib/security/loginPassword";
import { clientIp } from "@/lib/security/rateLimit";
import { LOGIN_FAILED_MESSAGE, TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ emailOrUsername: z.string().min(1).max(254), password: z.string().min(1).max(1000) });

/**
 * Called by the login page after the password step says a second step is
 * needed. Re-checks the password and lists the methods this account has. Any
 * other outcome gives the same generic failure as a wrong password.
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  const result = await checkLoginPassword(parsed.data.emailOrUsername, parsed.data.password, clientIp(req.headers));
  if (result.status === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  const methods: string[] = [];
  if (await isTotpEnabled(result.user.id)) methods.push("totp");
  if (passkeysEnabled() && (await hasPasskeys(result.user.id))) methods.push("passkey");
  if (!(await hasSecondFactor(result.user.id))) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  methods.push("recovery");
  return NextResponse.json({ methods });
}
