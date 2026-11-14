import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { hasSecondFactor } from "./factors";
import { checkStepUp } from "./grants";
import { TTL_MS } from "./challenges";

export const STEP_UP_COOKIE = "wl_stepup";

export function readStepUpCookie(): string | undefined {
  return cookies().get(STEP_UP_COOKIE)?.value;
}

/** httpOnly so scripts cannot read it, SameSite=Strict, Secure in production, only sent to security routes. */
export function setStepUpCookie(res: NextResponse, raw: string): void {
  res.cookies.set(STEP_UP_COOKIE, raw, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api/security",
    maxAge: Math.floor(TTL_MS.STEP_UP / 1000),
  });
}

export function clearStepUpCookie(res: NextResponse): void {
  res.cookies.set(STEP_UP_COOKIE, "", {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api/security",
    maxAge: 0,
  });
}

/**
 * True when a sensitive action may go ahead. An account with no second step
 * has nothing to prove here. An account with one needs a step-up from the last
 * 10 minutes.
 */
export async function hasFreshSecondStep(userId: string): Promise<boolean> {
  if (!(await hasSecondFactor(userId))) return true;
  const raw = readStepUpCookie();
  if (!raw) return false;
  return checkStepUp(userId, raw);
}
