import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn() },
  lessonRequiredAttendee: { findFirst: vi.fn() },
  phaseSchedulingRound: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn() },
  phaseTimeProposal: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  phaseOfferedDate: { findMany: vi.fn() },
  phaseTimeProposalResponse: { upsert: vi.fn(), findMany: vi.fn() },
  courseMembershipFindMany: vi.fn(),
  $transaction: vi.fn(async (arg: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};
// findMany lives on the model; attach properly
(prismaMock.courseMembership as Record<string, unknown>).findMany = prismaMock.courseMembershipFindMany;

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };
const student = { id: 55, cohortId: 1, userId: 7, role: "STUDENT" };

describe("requestRescheduleHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("moves a CONFIRMED round to COLLECTING and bumps the revision", async () => {
    const { requestRescheduleHandler } = await import("./requestReschedule.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, state: "CONFIRMED", revision: 1 });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    // The bump now also reads cohort members for the ROUND_OPEN outbox rows.
    prismaMock.courseMembershipFindMany.mockResolvedValue([]);
    const r = await requestRescheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r).toEqual({ revision: 2, state: "COLLECTING", joinedExistingRound: false });
    expect(prismaMock.phaseSchedulingRound.updateMany).toHaveBeenCalledWith({
      where: { id: 3, state: "CONFIRMED" },
      data: { state: "COLLECTING", revision: { increment: 1 } },
    });
  });

  it("joins an already-open round without bumping (anti-spam dedupe)", async () => {
    const { requestRescheduleHandler } = await import("./requestReschedule.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, state: "COLLECTING", revision: 2 });
    const r = await requestRescheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.joinedExistingRound).toBe(true);
    expect(prismaMock.phaseSchedulingRound.update).not.toHaveBeenCalled();
  });

  it("rejects an observer who is not required on any lesson of the phase", async () => {
    const { requestRescheduleHandler } = await import("./requestReschedule.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...student, role: "OBSERVER" });
    prismaMock.lessonRequiredAttendee.findFirst.mockResolvedValue(null);
    await expect(
      requestRescheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("proposals", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  function mockCurrentRound(revision = 1) {
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision });
  }

  it("rejects a proposal with start >= end", async () => {
    const { proposeTimeHandler } = await import("./proposals.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1 });
    await expect(
      proposeTimeHandler({
        ctx,
        input: { cohortId: 1, phase: "BASIC", date: "2027-01-05", startTime: "10:00", endTime: "09:00" },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseTimeProposal.create).not.toHaveBeenCalled();
  });

  it("blocks acceptance until every compulsory attendee said yes to the exact time", async () => {
    const { decideProposalHandler } = await import("./proposals.handler");
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 1,
      membershipId: 55,
      state: "PROPOSED",
    });
    mockCurrentRound(1);
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...student, role: "INSTRUCTOR" });
    prismaMock.courseMembershipFindMany.mockResolvedValue([{ id: 55 }, { id: 56 }, { id: 57 }]);
    prismaMock.phaseTimeProposalResponse.findMany.mockResolvedValue([{ membershipId: 55 }, { membershipId: 56 }]);
    await expect(decideProposalHandler({ ctx, input: { proposalId: 5, decision: "ACCEPTED" } })).rejects.toMatchObject(
      { code: "BAD_REQUEST" }
    );
    expect(prismaMock.phaseTimeProposal.update).not.toHaveBeenCalled();
  });

  it("accepts when all compulsory attendees confirmed", async () => {
    const { decideProposalHandler } = await import("./proposals.handler");
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 1,
      membershipId: 55,
      state: "PROPOSED",
    });
    mockCurrentRound(1);
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...student, role: "INSTRUCTOR" });
    prismaMock.courseMembershipFindMany.mockResolvedValue([{ id: 55 }, { id: 56 }]);
    prismaMock.phaseTimeProposalResponse.findMany.mockResolvedValue([{ membershipId: 55 }, { membershipId: 56 }]);
    prismaMock.phaseTimeProposal.update.mockResolvedValue({ id: 5, state: "ACCEPTED" });
    const r = await decideProposalHandler({ ctx, input: { proposalId: 5, decision: "ACCEPTED" } });
    expect(r.state).toBe("ACCEPTED");
  });

  it("lets the proposer withdraw their own proposal", async () => {
    const { decideProposalHandler } = await import("./proposals.handler");
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 1,
      membershipId: 55,
      state: "PROPOSED",
    });
    mockCurrentRound(1);
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.phaseTimeProposal.update.mockResolvedValue({ id: 5, state: "WITHDRAWN" });
    const r = await decideProposalHandler({ ctx, input: { proposalId: 5, decision: "WITHDRAWN" } });
    expect(r.state).toBe("WITHDRAWN");
  });

  it("rejects responses on a closed proposal", async () => {
    const { respondToProposalHandler } = await import("./proposals.handler");
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({ id: 5, cohortId: 1, phase: "BASIC", revision: 1, state: "ACCEPTED" });
    mockCurrentRound(1);
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    await expect(
      respondToProposalHandler({ ctx, input: { proposalId: 5, available: true } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects responding to a proposal from a stale revision", async () => {
    const { respondToProposalHandler } = await import("./proposals.handler");
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 1,
      state: "PROPOSED",
    });
    mockCurrentRound(2); // reschedule bumped the round
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    await expect(
      respondToProposalHandler({ ctx, input: { proposalId: 5, available: true } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseTimeProposalResponse.upsert).not.toHaveBeenCalled();
  });

  it("rejects accepting a proposal from a stale revision", async () => {
    const { decideProposalHandler } = await import("./proposals.handler");
    prismaMock.phaseTimeProposal.findUnique.mockResolvedValue({
      id: 5,
      cohortId: 1,
      phase: "BASIC",
      revision: 1,
      membershipId: 55,
      state: "PROPOSED",
    });
    mockCurrentRound(2);
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...student, role: "INSTRUCTOR" });
    await expect(decideProposalHandler({ ctx, input: { proposalId: 5, decision: "ACCEPTED" } })).rejects.toMatchObject(
      { code: "BAD_REQUEST" }
    );
    expect(prismaMock.phaseTimeProposal.update).not.toHaveBeenCalled();
  });

  it("rejects a custom-time proposal on a weekend (review BLOCK)", async () => {
    const { proposeTimeHandler } = await import("./proposals.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    await expect(
      proposeTimeHandler({
        ctx,
        input: { cohortId: 1, phase: "BASIC", date: "2027-01-02", startTime: "10:00", endTime: "11:30" }, // Saturday
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseTimeProposal.create).not.toHaveBeenCalled();
  });

  it("rejects a custom-time proposal on a Singapore public holiday", async () => {
    const { proposeTimeHandler } = await import("./proposals.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    await expect(
      proposeTimeHandler({
        ctx,
        input: { cohortId: 1, phase: "BASIC", date: "2026-12-25", startTime: "10:00", endTime: "11:30" }, // Christmas, Friday
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("public holidays") });
    expect(prismaMock.phaseTimeProposal.create).not.toHaveBeenCalled();
  });

  it("rejects a custom-time proposal outside the offered set, accepts one inside it (review BLOCK)", async () => {
    const { proposeTimeHandler } = await import("./proposals.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1 });
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([{ date: new Date("2027-01-05T00:00:00Z") }]);
    await expect(
      proposeTimeHandler({
        ctx,
        input: { cohortId: 1, phase: "BASIC", date: "2027-01-06", startTime: "10:00", endTime: "11:30" },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseTimeProposal.create).not.toHaveBeenCalled();
    prismaMock.phaseTimeProposal.create.mockResolvedValue({ id: 5 });
    await proposeTimeHandler({
      ctx,
      input: { cohortId: 1, phase: "BASIC", date: "2027-01-05", startTime: "09:30", endTime: "11:30" },
    });
    expect(prismaMock.phaseTimeProposal.create).toHaveBeenCalled();
  });

  it("rejects a custom-time proposal whose start instant is already past (cohort timezone)", async () => {
    const { proposeTimeHandler } = await import("./proposals.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(student);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 9 });
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    await expect(
      proposeTimeHandler({
        ctx,
        input: { cohortId: 1, phase: "BASIC", date: "2020-01-06", startTime: "10:00", endTime: "11:30" },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseTimeProposal.create).not.toHaveBeenCalled();
  });
});
