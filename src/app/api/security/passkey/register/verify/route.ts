import { NextResponse } from "next/server";
import { z } from "zod";
import { afterSecurityChange } from "@/lib/security/accountChanges";
import { passkeysOffResponse } from "@/lib/security/passkeyConfig";
import { finishPasskeyRegistration, registrationResponseSchema } from "@/lib/security/passkeys";
import { limiterKey, overLimit } from "@/lib/security/rateLimit";
import { generateRecoveryCodes, hasAnyRecoveryCodes } from "@/lib/security/recovery";
import { getSessionUser } from "@/lib/security/sessionUser";
import { clearStepUpCookie, hasFreshSecondStep } from "@/lib/security/stepUp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ response: registrationResponseSchema, name: z.string().max(60).optional() });

/**
 * Saves a new passkey after the browser's answer checks out: our origin, our
 * RP id, a fresh single use challenge for this user, and user verification.
 * The first time any second step is enabled, recovery codes are created and
 * returned once. Old sessions stop working and the response carries a permit.
 */
export async function POST(req: Request) {
  const off = passkeysOffResponse();
  if (off) return off;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That did not work. Try again." }, { status: 400 });

  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  if (await overLimit(limiterKey("passkey-add", user.id), 10, 15 * 60)) {
    return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  }

  const outcome = await finishPasskeyRegistration(user.id, parsed.data.response, parsed.data.name ?? "");
  if (outcome === "limit") return NextResponse.json({ error: "You have reached the limit of 10 passkeys." }, { status: 400 });
  if (outcome !== "ok") return NextResponse.json({ error: "That passkey could not be added. Try again." }, { status: 400 });

  const recoveryCodes = (await hasAnyRecoveryCodes(user.id)) ? null : await generateRecoveryCodes(user.id);
  const permit = await afterSecurityChange(user.id);
  const res = NextResponse.json({ ok: true, recoveryCodes, permit });
  clearStepUpCookie(res);
  return res;
}
