import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, limiterKey, overLimit } from "@/lib/security/rateLimit";
import { isResetTokenValid } from "@/lib/security/passwordReset";

const bodySchema = z.object({ token: z.string().min(10).max(200) });

/** Lets the reset page show the form or the error before the user types a password. Never logs the token. */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ valid: false });
  if (await overLimit(limiterKey("reset-validate:ip", clientIp(req.headers)), 30, 15 * 60)) {
    return NextResponse.json({ valid: false });
  }
  return NextResponse.json({ valid: await isResetTokenValid(parsed.data.token) });
}
