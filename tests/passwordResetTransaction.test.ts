import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    passwordResetToken: { findUnique: mocks.findUnique },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/security/password", () => ({ hashPassword: async () => "hashed" }));
vi.mock("@/lib/security/sessionVersion", () => ({ bumpSessionVersion: vi.fn(async () => 1) }));
vi.mock("@/lib/security/mail", () => ({ resetLinkMail: vi.fn(), sendMail: vi.fn() }));
vi.mock("@/lib/security/rateLimit", () => ({ limiterKey: vi.fn(), opportunisticCleanup: vi.fn(), overLimit: vi.fn() }));
vi.mock("@/lib/security/env", () => ({ getBaseUrl: () => "http://localhost:3000" }));

import { RESET_TX_OPTIONS, resetPasswordWithToken } from "@/lib/security/passwordReset";

function fakeTx(claimed: number) {
  const calls: string[] = [];
  const tx = {
    passwordResetToken: {
      updateMany: vi.fn(async (args: { where: { usedAt?: null } }) => {
        calls.push(args.where.usedAt === null && calls.length === 0 ? "claim" : "retire-others");
        return { count: calls.length === 1 ? claimed : 1 };
      }),
      findUniqueOrThrow: vi.fn(async () => {
        calls.push("find");
        return { userId: "u1", user: { id: "u1", email: "a@example.test" } };
      }),
    },
    user: {
      update: vi.fn(async () => {
        calls.push("update-user");
      }),
    },
  };
  return { tx, calls };
}

beforeEach(() => {
  mocks.findUnique.mockReset();
  mocks.transaction.mockReset();
  mocks.findUnique.mockResolvedValue({ usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
});

describe("resetPasswordWithToken transaction", () => {
  it("runs with the longer timeout", async () => {
    mocks.transaction.mockResolvedValue({ email: "a@example.test" });
    await resetPasswordWithToken("token", "a new passphrase here");
    expect(RESET_TX_OPTIONS).toEqual({ maxWait: 10000, timeout: 20000 });
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 10000, timeout: 20000 });
  });

  it("claims the token first, inside the transaction, so a link cannot work twice", async () => {
    const { tx, calls } = fakeTx(1);
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx));
    const result = await resetPasswordWithToken("token", "a new passphrase here");
    expect(result).toEqual({ email: "a@example.test" });
    expect(calls[0]).toBe("claim");
    expect(calls).toContain("update-user");
    expect(tx.passwordResetToken.updateMany.mock.calls[0][0]).toMatchObject({ where: { usedAt: null } });
  });

  it("changes nothing when the claim finds the token already used", async () => {
    const { tx } = fakeTx(0);
    mocks.transaction.mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx));
    expect(await resetPasswordWithToken("token", "a new passphrase here")).toBeNull();
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.passwordResetToken.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});
