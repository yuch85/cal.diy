import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  phaseSchedulingRound: { findUnique: vi.fn(), updateMany: vi.fn() },
  courseOutboxNotice: { createMany: vi.fn() },
  $transaction: vi.fn(),
};
prismaMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prismaMock));
vi.mock("@calcom/prisma", () => ({ prisma: prismaMock, default: prismaMock }));

const ctx = { user: { id: 7 } };
const input = { cohortId: 1, phase: "BASIC" as const };

describe("requestReschedule outbox", () => {
  afterEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prismaMock));
    vi.resetModules();
  });

  it("winning CAS writes one ROUND_OPEN row per member with an email, at the new revision", async () => {
    const { requestRescheduleHandler } = await import("./requestReschedule.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "STUDENT" });
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 9, state: "CONFIRMED", revision: 1 });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.courseMembership.findMany.mockResolvedValue([
      { id: 1, email: "a@x.test" },
      { id: 2, email: null },
      { id: 3, email: "o@x.test" },
    ]);
    prismaMock.courseOutboxNotice.createMany.mockResolvedValue({ count: 2 });
    await requestRescheduleHandler({ ctx, input } as never);
    const arg = prismaMock.courseOutboxNotice.createMany.mock.calls[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data.map((r: { membershipId: number }) => r.membershipId)).toEqual([1, 3]);
    expect(arg.data.every((r: { revision: number; kind: string }) => r.revision === 2 && r.kind === "ROUND_OPEN")).toBe(true);
  });

  it("a request joining an open round writes no notice", async () => {
    const { requestRescheduleHandler } = await import("./requestReschedule.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "STUDENT" });
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 9, state: "COLLECTING", revision: 2 });
    const r = await requestRescheduleHandler({ ctx, input } as never);
    expect(r).toMatchObject({ joinedExistingRound: true });
    expect(prismaMock.courseOutboxNotice.createMany).not.toHaveBeenCalled();
  });
});
