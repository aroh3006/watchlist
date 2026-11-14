import { NextResponse } from "next/server";
import { z } from "zod";
import { hasSecondFactor } from "@/lib/security/factors";
import { issueLoginTicket } from "@/lib/security/grants";
import { checkLoginPassword } from "@/lib/security/loginPassword";
import { passkeysOffResponse } from "@/lib/security/passkeyConfig";
import { authenticationResponseSchema } from "@/lib/security/passkeys";
import { clientIp } from "@/lib/security/rateLimit";
import { verifySecondStep, type SecondStepInput } from "@/lib/security/secondStep";
import { LOGIN_FAILED_MESSAGE, TOO_MANY_MESSAGE } from "@/lib/security/messages";

const credentials = { emailOrUsername: z.string().min(1).max(254), password: z.string().min(1).max(1000) };

const bodySchema = z.discriminatedUnion("method", [
  z.object({ ...credentials, method: z.literal("totp"), code: z.string().min(1).max(64) }),
  z.object({ ...credentials, method: z.literal("recovery"), code: z.string().min(1).max(64) }),
  z.object({ ...credentials, method: z.literal("passkey"), response: authenticationResponseSchema }),
]);

/**
 * Checks the password again and then the second step. On success returns a
 * one-time login ticket, which signIn() then needs. A wrong password and a
 * wrong code give the same message.
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  const body = parsed.data;
  if (body.method === "passkey") {
    const off = passkeysOffResponse();
    if (off) return off;
  }
  const ip = clientIp(req.headers);

  const result = await checkLoginPassword(body.emailOrUsername, body.password, ip);
  if (result.status === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (result.status === "invalid") return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });
  if (!(await hasSecondFactor(result.user.id))) return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  const input: SecondStepInput =
    body.method === "passkey"
      ? { method: "passkey", response: body.response, purpose: "PASSKEY_LOGIN" }
      : { method: body.method, code: body.code };
  const outcome = await verifySecondStep(result.user.id, input, ip);
  if (outcome === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (outcome === "invalid") return NextResponse.json({ error: LOGIN_FAILED_MESSAGE }, { status: 401 });

  return NextResponse.json({ ticket: await issueLoginTicket(result.user.id) });
}
