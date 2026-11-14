import { NextResponse } from "next/server";
import { z } from "zod";
import { issueStepUp } from "@/lib/security/grants";
import { clientIp } from "@/lib/security/rateLimit";
import { verifySecondStep } from "@/lib/security/secondStep";
import { getSessionUser } from "@/lib/security/sessionUser";
import { setStepUpCookie } from "@/lib/security/stepUp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({ method: z.enum(["totp", "recovery"]), code: z.string().min(1).max(64) });

/** Proves a second step inside a signed-in session. Valid for 10 minutes. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a code." }, { status: 400 });

  const outcome = await verifySecondStep(user.id, parsed.data, clientIp(req.headers));
  if (outcome === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (outcome === "invalid") return NextResponse.json({ error: "That code did not work." }, { status: 401 });

  const res = NextResponse.json({ ok: true });
  setStepUpCookie(res, await issueStepUp(user.id));
  return res;
}
