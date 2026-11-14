import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { afterSecurityChange } from "@/lib/security/accountChanges";
import { confirmPassword } from "@/lib/security/loginPassword";
import { passwordChangedMail, sendMailAfterResponse } from "@/lib/security/mail";
import { hashPassword, passwordSchema } from "@/lib/security/password";
import { getSessionUser } from "@/lib/security/sessionUser";
import { clearStepUpCookie, hasFreshSecondStep } from "@/lib/security/stepUp";
import { TOO_MANY_MESSAGE } from "@/lib/security/messages";

const bodySchema = z.object({
  currentPassword: z.string().min(1).max(1000),
  newPassword: passwordSchema,
  confirmPassword: z.string(),
});

/**
 * Changes the password of the signed-in user. Needs the current password and,
 * when the account has a second step, one from the last 10 minutes. Every
 * other session stops working. This tab keeps its own through the permit.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const { currentPassword, newPassword, confirmPassword: confirm } = parsed.data;
  if (newPassword !== confirm) return NextResponse.json({ error: "The two passwords do not match." }, { status: 400 });

  if (!(await hasFreshSecondStep(user.id))) {
    return NextResponse.json({ error: "Confirm a second step first.", needsStepUp: true }, { status: 403 });
  }
  const check = await confirmPassword(user.id, currentPassword);
  if (check === "locked") return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  if (check === "invalid") return NextResponse.json({ error: "Your current password is not right." }, { status: 400 });

  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(newPassword) } });
  const permit = await afterSecurityChange(user.id, { passwordChanged: true });
  sendMailAfterResponse(passwordChangedMail(user.email));

  const res = NextResponse.json({ ok: true, permit });
  clearStepUpCookie(res);
  return res;
}
