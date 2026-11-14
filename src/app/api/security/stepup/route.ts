import { NextResponse } from "next/server";
import { z } from "zod";
import { issueStepUp } from "@/lib/security/grants";
import { passkeysOffResponse } from "@/lib/security/passkeyConfig";
import { authenticationResponseSchema } from "@/lib/security/passkeys";
import { clientIp } from "@/lib/security/rateLimit";
import { verifySecondStep, type SecondStepInput } from "@/lib/security/secondStep";
import { getSessionUser } from "@/lib/security/sessionUser";
import { setStepUpCookie } from "@/lib/security/stepUp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("totp"), code: z.string().min(1).max(64) }),
  z.object({ method: z.literal("recovery"), code: z.string().min(1).max(64) }),
  z.object({ method: z.literal("passkey"), response: authenticationResponseSchema }),
]);

/** Proves a second step inside a signed-in session. Valid for 10 minutes. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a code." }, { status: 400 });

  if (parsed.data.method === "passkey") {
    const off = passkeysOffResponse();
    if (off) return off;
  }
  const input: SecondStepInput =
    parsed.data.method === "passkey"
      ? { method: "passkey", response: parsed.data.response, purpose: "PASSKEY_STEPUP" }
      : parsed.data;
  const outcome = await verifySecondStep(user.id, input, clientIp(req.headers));
  if (outcome === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (outcome === "invalid") return NextResponse.json({ error: "That code did not work." }, { status: 401 });

  const res = NextResponse.json({ ok: true });
  setStepUpCookie(res, await issueStepUp(user.id));
  return res;
}
