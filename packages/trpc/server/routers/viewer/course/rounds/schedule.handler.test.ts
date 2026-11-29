import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  courseLesson: { findMany: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn() },
  phaseSchedulingRound: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  phaseAvailability: { findMany: vi.fn() },
  phaseTimeProposal: { findMany: vi.fn() },
  phaseTimeProposalResponse: { findMany: vi.fn() },
  lessonAssignment: { deleteMany: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(async (arg: unknown, _opts?: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };
const instructorMembership = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };

// Two lessons, all marks shared on Jan 5 AM + Jan 6 AM.
function baseFixtures() {
  prismaMock.courseMembership.findFirst.mockResolvedValue(instructorMembership);
  prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
  prismaMock.courseLesson.findMany.mockResolvedValue([
    { id: 10, position: 1, title: "Day 1", assignment: null, requiredAttendees: [] },
    { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
  ]);
  prismaMock.courseMembership.findMany.mockResolvedValue([{ id: 1 }]);
  prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1 });
  prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COMMON_FOUND" });
  prismaMock.phaseAvailability.findMany.mockResolvedValue([
    { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
    { membershipId: 1, date: new Date("2027-01-06T00:00:00Z"), slot: "AM" },
  ]);
  prismaMock.phaseTimeProposal.findMany.mockResolvedValue([]);
  prismaMock.phaseTimeProposalResponse.findMany.mockResolvedValue([]);
}

describe("schedule handlers", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("propose returns the set plus its hash and moves COLLECTING -> COMMON_FOUND", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(2);
    expect(r.proposalHash).toMatch(/^[0-9a-f]{64}$/);
    expect(prismaMock.phaseSchedulingRound.updateMany).toHaveBeenCalledWith({
      where: { id: 3, revision: 1, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
      data: { state: "COMMON_FOUND" },
    });
  });

  it("rejects proposing while CONFIRMED (must reschedule first)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "CONFIRMED" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "CONFIRMED" });
    await expect(proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("confirm requires the proposalHash of the reviewed set", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.lessonAssignment.create.mockResolvedValue({});
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const ok = await confirmScheduleHandler({
      ctx,
      input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash },
    });
    expect(ok.state).toBe("CONFIRMED");
    expect(ok.assignment).toHaveLength(2);
  });

  it("confirm rejects a stale proposalHash (responses changed after review)", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    // marks change after review: Jan 6 AM withdrawn
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
      { membershipId: 1, date: new Date("2027-01-07T00:00:00Z"), slot: "AM" },
    ]);
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.lessonAssignment.create).not.toHaveBeenCalled();
  });

  it("confirm aborts when the round changed between validation and commit (CAS)", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    // propose CAS ok, confirm CAS loses (concurrent reschedule)
    prismaMock.phaseSchedulingRound.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 0 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});
