import { NextResponse } from "next/server";
import { z } from "zod";
import { hasSecondFactor } from "@/lib/security/factors";
import { issueLoginTicket } from "@/lib/security/grants";
import { checkLoginPassword } from "@/lib/security/loginPassword";
import { clientIp } from "@/lib/security/rateLimit";
import { verifySecondStep } from "@/lib/security/secondStep";
import { LOGIN_FAILED_MESSAGE, TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({
  emailOrUsername: z.string().min(1).max(254),
  password: z.string().min(1).max(1000),
  method: z.enum(["totp", "recovery"]),
  code: z.string().min(1).max(64),
});

/**
 * Checks the password again and then the second step. On success returns a
 * one-time login ticket, which signIn() then needs. A wrong password and a
 * wrong code give the same message.
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  const { emailOrUsername, password, method, code } = parsed.data;
  const ip = clientIp(req.headers);

  const result = await checkLoginPassword(emailOrUsername, password, ip);
  if (result.status === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  if (!(await hasSecondFactor(result.user.id))) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  const outcome = await verifySecondStep(result.user.id, { method, code }, ip);
  if (outcome === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (outcome === "invalid") return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  return NextResponse.json({ ticket: await issueLoginTicket(result.user.id) });
}
