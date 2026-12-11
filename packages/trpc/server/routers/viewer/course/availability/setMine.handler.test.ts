import { afterEach, describe, expect, it, vi } from "vitest";
const prismaMock = {
  courseCohort: { findUnique: vi.fn() },
  courseMembership: { findFirst: vi.fn() },
  $transaction: vi.fn(),
};
vi.mock("@calcom/prisma", () => ({ prisma: prismaMock, default: prismaMock }));
const ctx = { user: { id: 7 } };

describe("setMine availability entry", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });
  it("passes a single-grid change batch into the shared core", async () => {
    const { setMineHandler } = await import("./setMine.handler");
    const { setAvailabilityForMembership } = await import("../lib/setPhaseAvailabilityForMembership");
    // Mock the shared function at its module boundary for the route contract.
    const spy = vi
      .spyOn(await import("../lib/setPhaseAvailabilityForMembership"), "setAvailabilityForMembership")
      .mockResolvedValue({ count: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 3 });
    prismaMock.courseMembership.findFirst.mockResolvedValue({
      id: 55,
      cohortId: 3,
      userId: 7,
      role: "STUDENT",
    });
    await expect(
      setMineHandler({
        ctx,
        input: { cohortId: 3, changes: [{ date: "2027-01-05", slot: "AM", op: "add" }] } as never,
      })
    ).resolves.toEqual({ count: 1 });
    expect(spy).toHaveBeenCalledWith({
      cohortId: 3,
      membershipId: 55,
      changes: [{ date: "2027-01-05", slot: "AM", op: "add" }],
    });
    spy.mockRestore();
    void setAvailabilityForMembership;
  });
});
