export interface SecuritySummaryInput {
  totp: boolean;
  passkeys: number;
  recoveryRemaining: number;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * One quiet line for the Profile page. It only carries counts and on/off
 * state, never a secret, a code or a key.
 */
export function securitySummary({ totp, passkeys, recoveryRemaining }: SecuritySummaryInput): string {
  if (!totp && passkeys === 0) return "Authenticator app: Off";
  const parts: string[] = [];
  if (totp) {
    parts.push("Authenticator app: On");
    if (passkeys > 0) parts.push(plural(passkeys, "passkey", "passkeys"));
  } else {
    parts.push(`Passkeys: ${passkeys} added`);
  }
  parts.push(`${plural(recoveryRemaining, "recovery code", "recovery codes")} left`);
  return parts.join(", ");
}
