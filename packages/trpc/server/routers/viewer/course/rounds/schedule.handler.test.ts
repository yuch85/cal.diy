import { afterEach, describe, expect, it, vi } from "vitest";

const getBusyCalendarTimesMock = vi.fn();

const prismaMock = {
  courseMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  courseLesson: { findMany: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn() },
  phaseSchedulingRound: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn() },
  phaseAvailability: { findMany: vi.fn() },
  phaseOfferedDate: { findMany: vi.fn() },
  phaseTimeProposal: { findMany: vi.fn() },
  phaseTimeProposalResponse: { findMany: vi.fn() },
  lessonAssignment: { deleteMany: vi.fn(), create: vi.fn() },
  credential: { findMany: vi.fn() },
  selectedCalendar: { findMany: vi.fn() },
  $transaction: vi.fn(async (arg: unknown, _opts?: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

vi.mock("@calcom/features/calendars/lib/CalendarManager", () => ({
  getBusyCalendarTimes: getBusyCalendarTimesMock,
}));

vi.mock("@calcom/lib/logger", () => ({
  default: { getSubLogger: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));

const ctx = { user: { id: 7 } };
const instructorMembership = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };

// Fixture lessons; the findMany mock honors the where.id.in filter so
// computePhaseAssignment sees only the lessons it asked for.
let lessonsFixture: unknown[] = [];

// Two lessons, all marks shared on Jan 5 AM + Jan 6 AM.
function baseFixtures() {
  prismaMock.courseMembership.findFirst.mockResolvedValue(instructorMembership);
  prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
  prismaMock.phaseOfferedDate.findMany.mockResolvedValue([]); // no offered set: pool unbounded
  lessonsFixture = [
    { id: 10, position: 1, title: "Day 1", assignment: null, requiredAttendees: [] },
    { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
  ];
  prismaMock.courseLesson.findMany.mockImplementation((args?: { where?: { id?: { in?: number[] } } }) => {
    const ids = args?.where?.id?.in;
    return Promise.resolve(ids ? lessonsFixture.filter((l) => ids.includes((l as { id: number }).id)) : lessonsFixture);
  });
  prismaMock.courseMembership.findMany.mockResolvedValue([{ id: 1 }]);
  prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1 });
  prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COMMON_FOUND" });
  prismaMock.phaseAvailability.findMany.mockResolvedValue([
    { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
    { membershipId: 1, date: new Date("2027-01-06T00:00:00Z"), slot: "AM" },
  ]);
  prismaMock.phaseTimeProposal.findMany.mockResolvedValue([]);
  prismaMock.phaseTimeProposalResponse.findMany.mockResolvedValue([]);
  // No connected calendar by default: calendar busy is a graceful no-op
  // and every existing test exercises exactly that path.
  prismaMock.credential.findMany.mockResolvedValue([]);
  prismaMock.selectedCalendar.findMany.mockResolvedValue([]);
  getBusyCalendarTimesMock.mockResolvedValue({ success: true, data: [] });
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

  it("offered set bounds the pool: stale marks on removed dates stop counting (review BLOCK)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    // Marks exist on Jan 5 + Jan 6, but the instructor's offered set is
    // now ONLY Jan 5: two lessons cannot fit, so no assignment exists.
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([{ date: new Date("2027-01-05T00:00:00Z") }]);
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    await expect(proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    // Control: with the set covering both dates the same marks assign.
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { date: new Date("2027-01-05T00:00:00Z") },
      { date: new Date("2027-01-06T00:00:00Z") },
    ]);
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const ok = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(ok.proposal).toHaveLength(2);
  });

  it("weekend and past marks never enter the pool even with no offered set (review standing note)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    // Pre-gate writes could leave weekend/past marks in the DB. With no
    // defined set the pool still applies the weekday + not-past floor,
    // so the two lessons land on the two valid dates, not the stale ones.
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2020-01-06T00:00:00Z"), slot: "AM" }, // past
      { membershipId: 1, date: new Date("2027-01-09T00:00:00Z"), slot: "AM" }, // Saturday
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
      { membershipId: 1, date: new Date("2027-01-06T00:00:00Z"), slot: "AM" },
    ]);
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(2);
    expect(JSON.stringify(r.proposal)).not.toMatch(/2020|2027-01-09/);
  });

  it("accepted custom-time proposal on a non-offered date drops out of the pool (review BLOCK)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [{ id: 10, position: 1, title: "Day 1", assignment: null, requiredAttendees: [] }];
    prismaMock.phaseAvailability.findMany.mockResolvedValue([]); // no marks
    prismaMock.phaseTimeProposal.findMany.mockResolvedValue([
      {
        id: 9,
        date: new Date("2027-01-06T00:00:00Z"),
        startTime: new Date(Date.UTC(1970, 0, 1, 9, 30)),
        endTime: new Date(Date.UTC(1970, 0, 1, 11, 30)),
      },
    ]);
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([{ date: new Date("2027-01-05T00:00:00Z") }]);
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    await expect(proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    // Control: offered set includes the proposal date and it assigns.
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { date: new Date("2027-01-05T00:00:00Z") },
      { date: new Date("2027-01-06T00:00:00Z") },
    ]);
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const ok = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(ok.proposal[0].proposalId).toBe(9);
  });

  it("a reviewed set cannot confirm after the offered set is narrowed (review BLOCK)", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { date: new Date("2027-01-05T00:00:00Z") },
      { date: new Date("2027-01-06T00:00:00Z") },
    ]);
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.lessonAssignment.create.mockResolvedValue({});
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    // Instructor narrows the offered set after reviewing: Jan 6 removed.
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([{ date: new Date("2027-01-05T00:00:00Z") }]);
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toBeTruthy();
    expect(prismaMock.lessonAssignment.create).not.toHaveBeenCalled();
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

  function dbTime(min: number) {
    return new Date(Date.UTC(1970, 0, 1, Math.floor(min / 60), min % 60));
  }

  it("a session marked HELD earlier today survives the re-flow; only remaining lessons are re-assigned", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    const todayStr = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore" }).format(new Date());
    lessonsFixture = [
      {
        id: 10,
        position: 1,
        title: "Day 1",
        assignment: { id: 100, date: new Date(`${todayStr}T00:00:00Z`), startTime: dbTime(600), endTime: dbTime(690), status: "HELD" },
        requiredAttendees: [],
      },
      { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
    ];
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(1);
    expect(r.proposal[0].lessonId).toBe(11);
  });

  it("a past SCHEDULED session is NOT held - elapsed date is not delivery; it is re-flowed", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [
      {
        id: 10,
        position: 1,
        title: "Day 1",
        assignment: { id: 100, date: new Date("2026-11-20T00:00:00Z"), startTime: dbTime(600), endTime: dbTime(690), status: "SCHEDULED" },
        requiredAttendees: [],
      },
      { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
    ];
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(2);
  });

  it("a past CANCELLED session is history and is not re-flowed", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [
      {
        id: 10,
        position: 1,
        title: "Day 1",
        assignment: { id: 100, date: new Date("2026-11-20T00:00:00Z"), startTime: dbTime(600), endTime: dbTime(690), status: "CANCELLED" },
        requiredAttendees: [],
      },
      { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
    ];
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(1);
    expect(r.proposal[0].lessonId).toBe(11);
  });

  it("override path: explicit slots for remaining lessons confirm successfully", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 2 });
    prismaMock.lessonAssignment.create.mockResolvedValue({});
    const r = await confirmScheduleHandler({
      ctx,
      input: {
        cohortId: 1,
        phase: "BASIC",
        slots: [
          { lessonId: 10, date: "2027-01-05", slot: "AM" },
          { lessonId: 11, date: "2027-01-06", slot: "AM" },
        ],
      },
    });
    expect(r.state).toBe("CONFIRMED");
    expect(r.assignment).toHaveLength(2);
    expect(prismaMock.lessonAssignment.deleteMany).toHaveBeenCalledWith({ where: { lessonId: { in: [10, 11] } } });
  });

  it("override path: two sessions on one date need allowSameDay, then pass", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "PM" },
    ]);
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 2 });
    prismaMock.lessonAssignment.create.mockResolvedValue({});
    await expect(
      confirmScheduleHandler({
        ctx,
        input: {
          cohortId: 1,
          phase: "BASIC",
          slots: [
            { lessonId: 10, date: "2027-01-05", slot: "AM" },
            { lessonId: 11, date: "2027-01-05", slot: "PM" },
          ],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const ok = await confirmScheduleHandler({
      ctx,
      input: {
        cohortId: 1,
        phase: "BASIC",
        allowSameDay: true,
        slots: [
          { lessonId: 10, date: "2027-01-05", slot: "AM" },
          { lessonId: 11, date: "2027-01-05", slot: "PM" },
        ],
      },
    });
    expect(ok.state).toBe("CONFIRMED");
  });

  it("override path: a slot outside the common pool is rejected", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    await expect(
      confirmScheduleHandler({
        ctx,
        input: {
          cohortId: 1,
          phase: "BASIC",
          slots: [
            { lessonId: 10, date: "2027-01-05", slot: "AM" },
            { lessonId: 11, date: "2027-01-09", slot: "AM" },
          ],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.lessonAssignment.create).not.toHaveBeenCalled();
  });

  it("a confirm can never follow a confirm (CAS requires COLLECTING/COMMON_FOUND)", async () => {
    const { proposeScheduleHandler, confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseSchedulingRound.updateMany
      .mockResolvedValueOnce({ count: 1 }) // propose CAS
      .mockResolvedValueOnce({ count: 0 }); // confirm CAS loses: round already CONFIRMED
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 0 });
    const p = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    await expect(
      confirmScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC", proposalHash: p.proposalHash } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("confirm refuses to schedule at a past start instant", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2020-01-05T00:00:00Z"), slot: "AM" },
      { membershipId: 1, date: new Date("2020-01-06T00:00:00Z"), slot: "AM" },
    ]);
    await expect(
      confirmScheduleHandler({
        ctx,
        input: {
          cohortId: 1,
          phase: "BASIC",
          slots: [
            { lessonId: 10, date: "2020-01-05", slot: "AM" },
            { lessonId: 11, date: "2020-01-06", slot: "AM" },
          ],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.lessonAssignment.create).not.toHaveBeenCalled();
  });

  it("a CANCELLED occurrence does NOT pin the chronological floor (HELD only)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [
      {
        id: 10,
        position: 1,
        title: "Day 1",
        assignment: { id: 100, date: new Date("2027-06-01T00:00:00Z"), startTime: dbTime(600), endTime: dbTime(690), status: "CANCELLED" },
        requiredAttendees: [],
      },
      { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [] },
    ];
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(1);
    // The cancelled June occurrence must not force remaining sessions
    // after it; the lesson takes the first common slot.
    expect(r.proposal[0].date).toBe("2027-01-05");
  });

  it("override path: an accepted custom-time proposal can fill a slot at its exact times", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseTimeProposal.findMany.mockResolvedValue([
      {
        id: 42,
        date: new Date("2027-01-06T00:00:00Z"),
        startTime: dbTime(13 * 60),
        endTime: dbTime(14 * 60 + 30),
      },
    ]);
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 2 });
    prismaMock.lessonAssignment.create.mockResolvedValue({});
    const r = await confirmScheduleHandler({
      ctx,
      input: {
        cohortId: 1,
        phase: "BASIC",
        slots: [
          { lessonId: 10, date: "2027-01-05", slot: "AM" },
          { lessonId: 11, date: "2027-01-06", proposalId: 42 },
        ],
      },
    });
    expect(r.state).toBe("CONFIRMED");
    expect(r.assignment[1]).toMatchObject({ lessonId: 11, date: "2027-01-06", startMin: 780, endMin: 870, proposalId: 42 });
  });

  it("override path: a custom-time slot is rejected when a required observer has not confirmed that proposal", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [
      { id: 10, position: 1, title: "Day 1", assignment: null, requiredAttendees: [] },
      { id: 11, position: 2, title: "Day 2", assignment: null, requiredAttendees: [{ membershipId: 99 }] },
    ];
    prismaMock.courseMembership.findMany.mockResolvedValue([{ id: 1 }, { id: 99 }]);
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
      { membershipId: 99, date: new Date("2027-01-06T00:00:00Z"), slot: "AM" }, // AM/PM mark is NOT consent to the custom time
    ]);
    prismaMock.phaseTimeProposal.findMany.mockResolvedValue([
      { id: 42, date: new Date("2027-01-06T00:00:00Z"), startTime: dbTime(13 * 60), endTime: dbTime(14 * 60 + 30) },
    ]);
    prismaMock.phaseTimeProposalResponse.findMany.mockResolvedValue([]); // observer never answered the proposal
    await expect(
      confirmScheduleHandler({
        ctx,
        input: {
          cohortId: 1,
          phase: "BASIC",
          slots: [
            { lessonId: 10, date: "2027-01-05", slot: "AM" },
            { lessonId: 11, date: "2027-01-06", proposalId: 42 },
          ],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.lessonAssignment.create).not.toHaveBeenCalled();
  });

  it("override path: same-day AM/PM + custom-time combination works under allowSameDay without bypassing consent", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
    ]);
    prismaMock.phaseTimeProposal.findMany.mockResolvedValue([
      { id: 42, date: new Date("2027-01-05T00:00:00Z"), startTime: dbTime(13 * 60), endTime: dbTime(14 * 60 + 30) },
    ]);
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonAssignment.deleteMany.mockResolvedValue({ count: 2 });
    prismaMock.lessonAssignment.create.mockResolvedValue({});
    // Without allowSameDay: rejected.
    await expect(
      confirmScheduleHandler({
        ctx,
        input: {
          cohortId: 1,
          phase: "BASIC",
          slots: [
            { lessonId: 10, date: "2027-01-05", slot: "AM" },
            { lessonId: 11, date: "2027-01-05", proposalId: 42 },
          ],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // With allowSameDay: accepted, custom times preserved.
    const ok = await confirmScheduleHandler({
      ctx,
      input: {
        cohortId: 1,
        phase: "BASIC",
        allowSameDay: true,
        slots: [
          { lessonId: 10, date: "2027-01-05", slot: "AM" },
          { lessonId: 11, date: "2027-01-05", proposalId: 42 },
        ],
      },
    });
    expect(ok.assignment[1]).toMatchObject({ startMin: 780, endMin: 870, proposalId: 42 });
  });

  function withConnectedCalendar(busyData: { start: string; end: string }[]) {
    prismaMock.credential.findMany.mockResolvedValue([{ id: 9, type: "google_calendar", invalid: false }]);
    prismaMock.selectedCalendar.findMany.mockResolvedValue([{ externalId: "primary", integration: "google_calendar" }]);
    getBusyCalendarTimesMock.mockResolvedValue({ success: true, data: busyData });
  }

  it("propose skips slots overlapping the instructor's connected calendar (PRD req 13/44)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [
      { id: 10, position: 1, title: "Day 1", length: 90, assignment: null, requiredAttendees: [] },
      { id: 11, position: 2, title: "Day 2", length: 90, assignment: null, requiredAttendees: [] },
    ];
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { membershipId: 1, date: new Date("2027-01-05T00:00:00Z"), slot: "AM" },
      { membershipId: 1, date: new Date("2027-01-06T00:00:00Z"), slot: "AM" },
      { membershipId: 1, date: new Date("2027-01-07T00:00:00Z"), slot: "AM" },
    ]);
    // Busy 10:00-11:00 SGT on Jan 5 = 02:00-03:00 UTC: blocks the AM slot.
    withConnectedCalendar([{ start: "2027-01-05T02:00:00Z", end: "2027-01-05T03:00:00Z" }]);
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal.map((a) => a.date)).toEqual(["2027-01-06", "2027-01-07"]);
    // Control: same marks with no calendar busy picks Jan 5 + Jan 6.
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    getBusyCalendarTimesMock.mockResolvedValue({ success: true, data: [] });
    const ok = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(ok.proposal.map((a) => a.date)).toEqual(["2027-01-05", "2027-01-06"]);
  });

  it("confirm override rejects a slot overlapping the instructor's connected calendar", async () => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    lessonsFixture = [
      { id: 10, position: 1, title: "Day 1", length: 90, assignment: null, requiredAttendees: [] },
      { id: 11, position: 2, title: "Day 2", length: 90, assignment: null, requiredAttendees: [] },
    ];
    withConnectedCalendar([{ start: "2027-01-05T02:00:00Z", end: "2027-01-05T03:00:00Z" }]);
    await expect(
      confirmScheduleHandler({
        ctx,
        input: {
          cohortId: 1,
          phase: "BASIC",
          slots: [
            { lessonId: 10, date: "2027-01-05", slot: "AM" },
            { lessonId: 11, date: "2027-01-06", slot: "AM" },
          ],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("connected calendar") });
    expect(prismaMock.lessonAssignment.create).not.toHaveBeenCalled();
  });

  it("a calendar fetch failure never blocks scheduling (graceful no-op)", async () => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    baseFixtures();
    prismaMock.credential.findMany.mockResolvedValue([{ id: 9, type: "google_calendar", invalid: false }]);
    prismaMock.selectedCalendar.findMany.mockResolvedValue([{ externalId: "primary", integration: "google_calendar" }]);
    getBusyCalendarTimesMock.mockRejectedValue(new Error("google down"));
    prismaMock.phaseSchedulingRound.findUnique.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    const r = await proposeScheduleHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(r.proposal).toHaveLength(2);
  });
});
