import { NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { clientIp } from "@/lib/security/rateLimit";
import { processResetRequest } from "@/lib/security/passwordReset";
import { padTo } from "@/lib/security/timing";
import { GENERIC_RESET_MESSAGE } from "@/lib/security/messages";

const RESPONSE_MS = 700;

const bodySchema = z.object({ email: z.string().trim().email().max(254) });

/**
 * Same response for known and unknown emails, and the same response time. The
 * request is answered after a fixed delay. Everything that depends on the
 * account existing (limits, lookup, token, email) runs in the background, so
 * it cannot change how long the response takes.
 */
export async function POST(req: Request) {
  const started = Date.now();
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  const email = parsed.data.email.toLowerCase();
  const ip = clientIp(req.headers);

  waitUntil(
    processResetRequest(email, ip).catch((err: unknown) => {
      // Never changes the response. Never logs the email or any token.
      console.error("[password-forgot] failed", err instanceof Error ? err.name : "error");
    })
  );

  await padTo(started, RESPONSE_MS);
  return NextResponse.json({ ok: true, message: GENERIC_RESET_MESSAGE });
}
