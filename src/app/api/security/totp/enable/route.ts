import { NextResponse } from "next/server";
import { z } from "zod";
import { afterSecurityChange } from "@/lib/security/accountChanges";
import { limiterKey, overLimit } from "@/lib/security/rateLimit";
import { generateRecoveryCodes, hasAnyRecoveryCodes } from "@/lib/security/recovery";
import { getSessionUser } from "@/lib/security/sessionUser";
import { clearStepUpCookie, hasFreshSecondStep } from "@/lib/security/stepUp";
import { confirmTotpSetup } from "@/lib/security/totp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ code: z.string().min(1).max(16) });

/**
 * Turns the authenticator app on, but only when a code from it matches the
 * pending secret. The first time any second step is enabled, ten recovery
 * codes are created and returned once. Old sessions stop working and the
 * response carries a permit so this tab keeps its own.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the 6 digit code." }, { status: 400 });

  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  if (await overLimit(limiterKey("totp-enable", user.id), 10, 15 * 60)) {
    return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  }
  if (!(await confirmTotpSetup(user.id, parsed.data.code))) {
    return NextResponse.json({ error: "That code did not work. Check the code and try again." }, { status: 400 });
  }

  const recoveryCodes = (await hasAnyRecoveryCodes(user.id)) ? null : await generateRecoveryCodes(user.id);
  const permit = await afterSecurityChange(user.id);
  const res = NextResponse.json({ ok: true, recoveryCodes, permit });
  clearStepUpCookie(res);
  return res;
}
