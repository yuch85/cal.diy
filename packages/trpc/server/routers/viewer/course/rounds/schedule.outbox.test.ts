import { afterEach, describe, expect, it, vi } from "vitest";

// Outbox behaviour of confirmScheduleHandler (separate from the author's
// schedule.handler.test.ts). Prisma is mocked: this proves the handler
// logic, not the real DB (see scripts/course-live-proof.sh for that).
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
  phaseOfferedDate: { findMany: vi.fn() },
  courseOutboxNotice: { createMany: vi.fn() },
  credential: { findMany: vi.fn() },
  selectedCalendar: { findMany: vi.fn() },
  $transaction: vi.fn(),
};
vi.mock("@calcom/prisma", () => ({ prisma: prismaMock, default: prismaMock }));

const getBusyCalendarTimesMock = vi.fn();
vi.mock("@calcom/features/calendars/lib/CalendarManager", () => ({
  getBusyCalendarTimes: getBusyCalendarTimesMock,
}));
vi.mock("@calcom/lib/logger", () => ({
  default: { getSubLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));

const ctx = { user: { id: 7 } };
let lessonsFixture: unknown[] = [];
const dbTime = (min: number) => new Date(Date.UTC(1970, 0, 1, Math.floor(min / 60), min % 60));

function fixtures() {
  prismaMock.$transaction.mockImplementation(async (arg: unknown) =>
    Array.isArray(arg) ? Promise.all(arg) : (arg as (p: typeof prismaMock) => unknown)(prismaMock)
  );
  prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" });
  prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
  // No connected calendar in these tests: the calendar-busy read is a no-op.
  prismaMock.credential.findMany.mockResolvedValue([]);
  prismaMock.selectedCalendar.findMany.mockResolvedValue([]);
  getBusyCalendarTimesMock.mockResolvedValue({ success: true, data: [] });
  lessonsFixture = [
    {
      id: 10,
      position: 1,
      title: "Day 1",
      assignment: { id: 100, date: new Date("2026-11-20T00:00:00Z"), startTime: dbTime(600), endTime: dbTime(690), status: "HELD" },
      requiredAttendees: [],
    },
    { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
  ];
  prismaMock.courseLesson.findMany.mockImplementation((args?: { where?: { id?: { in?: number[] } } }) => {
    const ids = args?.where?.id?.in;
    return Promise.resolve(ids ? lessonsFixture.filter((l) => ids.includes((l as { id: number }).id)) : lessonsFixture);
  });
  // member 1 instructor (email), 2 observer (email), 3 name-only (no email)
  const all = [
    { id: 1, email: "i@x.test", role: "INSTRUCTOR" },
    { id: 2, email: "o@x.test", role: "OBSERVER" },
    { id: 3, email: null, role: "OBSERVER" },
  ];
  // Honors the role filter the solver uses, like the real query.
  prismaMock.courseMembership.findMany.mockImplementation((args?: { where?: { role?: { in?: string[] } } }) => {
    const roles = args?.where?.role?.in;
    return Promise.resolve(roles ? all.filter((m) => roles.includes(m.role)) : all);
  });
  prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 4 });
  prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 4, state: "COMMON_FOUND" });
  prismaMock.phaseAvailability.findMany.mockResolvedValue([
    { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
  ]);
  prismaMock.phaseOfferedDate.findMany.mockResolvedValue([]);
  prismaMock.phaseTimeProposal.findMany.mockResolvedValue([]);
  prismaMock.phaseTimeProposalResponse.findMany.mockResolvedValue([]);
  prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.lessonAssignment.create.mockResolvedValue({});
  prismaMock.courseOutboxNotice.createMany.mockResolvedValue({ count: 2 });
}

describe("confirm outbox", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("writes one consolidated CONFIRM_SUMMARY per member with an email, upcoming rows only, held as a count, no tokens", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    fixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } });
    const arg = prismaMock.courseOutboxNotice.createMany.mock.calls[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data.map((r: { membershipId: number }) => r.membershipId)).toEqual([1, 2]);
    for (const row of arg.data) {
      expect(row).toMatchObject({ cohortId: 1, roundId: 3, revision: 4, kind: "CONFIRM_SUMMARY" });
      expect(row.payload.upcoming.map((x: { lessonId: number }) => x.lessonId)).toEqual([11]);
      expect(row.payload.heldCount).toBe(1);
      expect(row.payload.cancelled).toEqual([]);
      expect(JSON.stringify(row)).not.toMatch(/tokenHash/i);
    }
  });

  it("the confirm that fixes the LAST lesson carries the whole-course state in the same single row", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    fixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const base = prismaMock.courseLesson.findMany.getMockImplementation()!;
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    prismaMock.courseLesson.findMany.mockImplementation((args?: { select?: { phase?: boolean } }) =>
      args?.select?.phase
        ? Promise.resolve([
            { id: 10, phase: "BASIC", position: 1, title: "Day 1", assignment: { date: d("2026-11-20"), startTime: dbTime(600), endTime: dbTime(690), status: "HELD" } },
            { id: 11, phase: "BASIC", position: 2, title: "Day 2", assignment: { date: d("2027-01-05"), startTime: dbTime(600), endTime: dbTime(690), status: "SCHEDULED" } },
            { id: 20, phase: "ADVANCED", position: 1, title: "Adv 1", assignment: { date: d("2027-02-02"), startTime: dbTime(900), endTime: dbTime(990), status: "SCHEDULED" } },
          ])
        : base(args)
    );
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } });
    const rows = prismaMock.courseOutboxNotice.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(2); // still one row per recipient, not two kinds
    for (const row of rows) {
      expect(row.kind).toBe("CONFIRM_SUMMARY");
      expect(row.payload.scope).toBe("COURSE_FINAL");
      expect(row.payload.course.BASIC.heldCount).toBe(1);
      expect(row.payload.course.ADVANCED.upcoming).toEqual([
        { lessonId: 20, position: 1, title: "Adv 1", date: "2027-02-02", startMin: 900, endMin: 990 },
      ]);
    }
  });

  it("an unscheduled lesson elsewhere in the cohort keeps the row a plain phase summary", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    fixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } });
    for (const row of prismaMock.courseOutboxNotice.createMany.mock.calls[0][0].data) {
      expect(row.payload.scope).toBeUndefined();
      expect(row.payload.course).toBeUndefined();
    }
  });

  it("writes nothing when the confirm CAS loses (reschedule landed)", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    fixtures();
    prismaMock.phaseSchedulingRound.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.courseOutboxNotice.createMany).not.toHaveBeenCalled();
  });
});

describe("confirm concurrency errors", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("maps a Prisma P2034 serialization failure to CONFLICT and writes no outbox rows", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    fixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("write conflict"), { code: "P2034" }));
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.courseOutboxNotice.createMany).not.toHaveBeenCalled();
  });

  it("does not swallow other database errors", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    fixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "P2002" }));
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
