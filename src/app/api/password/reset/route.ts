import { NextResponse } from "next/server";
import { z } from "zod";
import { passwordSchema } from "@/lib/security/password";
import { passwordChangedMail, sendMailAfterResponse } from "@/lib/security/mail";
import { resetPasswordWithToken } from "@/lib/security/passwordReset";
import { clientIp, limiterKey, overLimit } from "@/lib/security/rateLimit";
import { INVALID_LINK_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({
  token: z.string().min(10).max(200),
  password: passwordSchema,
  confirmPassword: z.string(),
});

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    const tokenBad = parsed.error.issues.some((issue) => issue.path[0] === "token");
    return NextResponse.json(
      { error: tokenBad ? INVALID_LINK_MESSAGE : (parsed.error.issues[0]?.message ?? "Invalid input") },
      { status: 400 }
    );
  }
  const { token, password, confirmPassword } = parsed.data;

  const [ipLimited, tokenLimited] = await Promise.all([
    overLimit(limiterKey("reset-submit:ip", clientIp(req.headers)), 10, 15 * 60),
    overLimit(limiterKey("reset-submit:token", token), 10, 15 * 60),
  ]);
  if (ipLimited || tokenLimited) {
    return NextResponse.json({ error: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  }

  if (password !== confirmPassword) {
    return NextResponse.json({ error: "The two passwords do not match." }, { status: 400 });
  }

  const result = await resetPasswordWithToken(token, password);
  if (!result) return NextResponse.json({ error: INVALID_LINK_MESSAGE }, { status: 400 });

  sendMailAfterResponse(passwordChangedMail(result.email));
  return NextResponse.json({ ok: true });
}
