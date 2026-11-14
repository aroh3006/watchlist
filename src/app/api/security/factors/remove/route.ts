import { NextResponse } from "next/server";
import { z } from "zod";
import { afterSecurityChange } from "@/lib/security/accountChanges";
import { hasSecondFactor } from "@/lib/security/factors";
import { confirmPassword } from "@/lib/security/loginPassword";
import { deleteRecoveryCodes } from "@/lib/security/recovery";
import { getSessionUser } from "@/lib/security/sessionUser";
import { clearStepUpCookie, hasFreshSecondStep } from "@/lib/security/stepUp";
import { removeTotp } from "@/lib/security/totp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ type: z.literal("totp"), password: z.string().min(1).max(1000) });

/**
 * Removes a second step. Needs the password and a second step from the last
 * 10 minutes (a recovery code counts). Removing the last one turns two-factor
 * off and deletes the recovery codes with it.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter your password." }, { status: 400 });

  if (!(await hasSecondFactor(user.id))) return NextResponse.json({ error: "Nothing to remove." }, { status: 400 });
  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  const password = await confirmPassword(user.id, parsed.data.password);
  if (password === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (password === "invalid") return NextResponse.json({ error: "That password is not right." }, { status: 400 });

  await removeTotp(user.id);
  const stillOn = await hasSecondFactor(user.id);
  if (!stillOn) await deleteRecoveryCodes(user.id);

  const permit = await afterSecurityChange(user.id);
  const res = NextResponse.json({ ok: true, twoFactorEnabled: stillOn, permit });
  clearStepUpCookie(res);
  return res;
}
