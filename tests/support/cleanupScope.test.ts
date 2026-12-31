import { describe, expect, it, vi } from "vitest";
import { deleteOwnedRows } from "./cleanup";

const mocks = vi.hoisted(() => ({
  rateLimitDelete: vi.fn(),
  tokenDelete: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    rateLimitCounter: { deleteMany: mocks.rateLimitDelete },
    passwordResetToken: { deleteMany: mocks.tokenDelete },
  },
}));

function fakeDb() {
  return { user: { deleteMany: vi.fn(async () => ({})) }, show: { deleteMany: vi.fn(async () => ({})) } };
}

describe("deleteOwnedRows", () => {
  it("deletes only by the ids it is given", async () => {
    const db = fakeDb();
    await deleteOwnedRows(db, { userIds: ["u1", "u2"], showIds: ["s1"] });
    expect(db.show.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["s1"] } } });
    expect(db.user.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["u1", "u2"] } } });
  });

  it("deletes nothing when it is given no ids", async () => {
    const db = fakeDb();
    await deleteOwnedRows(db, {});
    await deleteOwnedRows(db, { userIds: [], showIds: [] });
    expect(db.show.deleteMany).not.toHaveBeenCalled();
    expect(db.user.deleteMany).not.toHaveBeenCalled();
  });
});

describe("test setup", () => {
  it("switches off the app's housekeeping delete, which removes other users' expired rows", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // the real function runs when this is below 0.02
    const { opportunisticCleanup } = await import("@/lib/security/rateLimit");
    await opportunisticCleanup();
    expect(mocks.rateLimitDelete).not.toHaveBeenCalled();
    expect(mocks.tokenDelete).not.toHaveBeenCalled();
  });
});
