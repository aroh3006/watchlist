import { NextResponse } from "next/server";
import { z } from "zod";
import { hasSecondFactor } from "@/lib/security/factors";
import { confirmPassword } from "@/lib/security/loginPassword";
import { generateRecoveryCodes } from "@/lib/security/recovery";
import { getSessionUser } from "@/lib/security/sessionUser";
import { hasFreshSecondStep } from "@/lib/security/stepUp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ password: z.string().min(1).max(1000) });

/**
 * Makes a new set of ten and invalidates the old set. Needs the password and a
 * second step from the last 10 minutes. The new codes are shown once and cannot
 * be read back later, only hashes are stored.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter your password." }, { status: 400 });

  if (!(await hasSecondFactor(user.id))) return NextResponse.json({ error: "Turn on two-factor first." }, { status: 400 });
  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  const password = await confirmPassword(user.id, parsed.data.password);
  if (password === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (password === "invalid") return NextResponse.json({ error: "That password is not right." }, { status: 400 });

  return NextResponse.json({ ok: true, recoveryCodes: await generateRecoveryCodes(user.id) });
}
