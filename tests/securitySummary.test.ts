import { describe, expect, it } from "vitest";
import { securitySummary } from "@/lib/security/summary";

describe("securitySummary", () => {
  it("says Off when there is no second step", () => {
    expect(securitySummary({ totp: false, passkeys: 0, recoveryRemaining: 0 })).toBe("Authenticator app: Off");
  });

  it("shows the authenticator state and the recovery code count", () => {
    expect(securitySummary({ totp: true, passkeys: 0, recoveryRemaining: 10 })).toBe(
      "Authenticator app: On, 10 recovery codes left"
    );
  });

  it("uses the singular for one recovery code", () => {
    expect(securitySummary({ totp: true, passkeys: 0, recoveryRemaining: 1 })).toBe(
      "Authenticator app: On, 1 recovery code left"
    );
  });

  it("adds the passkey count when both are set", () => {
    expect(securitySummary({ totp: true, passkeys: 2, recoveryRemaining: 7 })).toBe(
      "Authenticator app: On, 2 passkeys, 7 recovery codes left"
    );
  });

  it("describes a passkey only account without calling it Off", () => {
    expect(securitySummary({ totp: false, passkeys: 1, recoveryRemaining: 10 })).toBe(
      "Passkeys: 1 added, 10 recovery codes left"
    );
  });
});
