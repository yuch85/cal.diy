import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findUnique: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  phaseAvailability: { count: vi.fn(), findMany: vi.fn() },
  phaseTimeProposal: { findMany: vi.fn() },
  phaseOfferedDate: { findMany: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const time = (s: string) => new Date(`1970-01-01T${s}:00.000Z`);

function cohortWith(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    name: "Angel Academy Jan 2027",
    timezone: "Asia/Singapore",
    phaseOpenings: [{ phase: "BASIC" }],
    rounds: [{ phase: "BASIC", revision: 2, state: "COLLECTING" }],
    lessons: [],
    ...overrides,
  };
}

describe("getDashboardForMembership", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  function mockNoProposals() {
    prismaMock.phaseTimeProposal.findMany.mockResolvedValue([]);
    prismaMock.phaseAvailability.findMany.mockResolvedValue([]);
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([]);
  }

  it("rejects a membership from another cohort", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 2 });
    await expect(getDashboardForMembership(1, 55)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("flags an open phase with no current-revision marks as needing availability", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith());
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(0);
    const d = await getDashboardForMembership(1, 55);
    const basic = d.attention.find((a) => a.phase === "BASIC");
    expect(basic?.state).toBe("NEEDS_AVAILABILITY");
    expect(basic?.roundRevision).toBe(2);
    const adv = d.attention.find((a) => a.phase === "ADVANCED");
    expect(adv?.state).toBe("PHASE_NOT_OPEN");
  });

  it("treats current-revision marks as responded", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith());
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(4);
    const d = await getDashboardForMembership(1, 55);
    expect(d.attention.find((a) => a.phase === "BASIC")?.state).toBe("RESPONDED");
  });

  it("shows assigned lessons chronologically as scheduled, others unscheduled", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith({
        lessons: [
          {
            id: 11,
            phase: "BASIC",
            position: 2,
            title: "Basic Day 2",
            assignment: { date: day("2027-01-06"), startTime: time("10:00"), endTime: time("11:30") },
          },
          {
            id: 10,
            phase: "BASIC",
            position: 1,
            title: "Basic Day 1",
            assignment: { date: day("2027-01-05"), startTime: time("10:00"), endTime: time("11:30") },
          },
          { id: 12, phase: "BASIC", position: 3, title: "Basic Day 3", assignment: null },
        ],
      })
    );
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(0);
    const d = await getDashboardForMembership(1, 55);
    expect(d.scheduled.map((l) => l.lessonId)).toEqual([10, 11]);
    expect(d.scheduled[0].date).toBe("2027-01-05");
    expect(d.scheduled[0].startTime).toBe("10:00");
    expect(d.unscheduled.map((l) => l.lessonId)).toEqual([12]);
  });

  it("lists open proposals with my response state", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith());
    prismaMock.phaseAvailability.count.mockResolvedValue(0);
    prismaMock.phaseTimeProposal.findMany.mockResolvedValue([
      {
        id: 5,
        phase: "BASIC",
        date: day("2027-01-08"),
        startTime: time("08:30"),
        endTime: time("10:00"),
        proposedBy: { displayName: "A. Student" },
        responses: [{ available: true }],
      },
      {
        id: 6,
        phase: "BASIC",
        date: day("2027-01-09"),
        startTime: time("17:00"),
        endTime: time("18:30"),
        proposedBy: { displayName: "B. Student" },
        responses: [],
      },
    ]);
    const d = await getDashboardForMembership(1, 55);
    expect(d.proposals).toHaveLength(2);
    expect(d.proposals[0].myResponse).toBe(true);
    expect(d.proposals[0].startTime).toBe("08:30");
    expect(d.proposals[1].myResponse).toBeNull();
  });

  it("shows held and cancelled sessions as what they are, never as live confirmations", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith({
        lessons: [
          {
            id: 10,
            phase: "BASIC",
            position: 1,
            title: "Day 1",
            assignment: {
              date: day("2027-01-05"),
              startTime: time("10:00"),
              endTime: time("11:30"),
              status: "HELD",
            },
          },
          {
            id: 11,
            phase: "BASIC",
            position: 2,
            title: "Day 2",
            assignment: {
              date: day("2027-01-06"),
              startTime: time("10:00"),
              endTime: time("11:30"),
              status: "CANCELLED",
            },
          },
          {
            id: 12,
            phase: "BASIC",
            position: 3,
            title: "Day 3",
            assignment: {
              date: day("2027-01-07"),
              startTime: time("10:00"),
              endTime: time("11:30"),
              status: "SCHEDULED",
            },
          },
        ],
      })
    );
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(3);
    const dash = await getDashboardForMembership(1, 55);
    expect(dash.scheduled.map((l) => [l.lessonId, l.state])).toEqual([
      [10, "HELD"],
      [11, "CANCELLED"],
      [12, "SCHEDULED"],
    ]);
    expect(dash.unscheduled).toEqual([]);
    // The dropped-out lesson is visible, not silent.
    const basic = dash.attention.find((a) => a.phase === "BASIC");
    expect(basic?.cancelledNotReplaced).toBe(1);
  });

  it("exposes a weekday marking window and the membership's current-revision marks only", async () => {
    const { getDashboardForMembership, MARKING_WINDOW_MAX_DATES } = await import(
      "./getDashboardForMembership"
    );
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith());
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(1);
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { phase: "BASIC", revision: 2, date: day("2027-01-05"), slot: "AM" }, // current revision
      { phase: "BASIC", revision: 1, date: day("2027-01-04"), slot: "PM" }, // stale revision
    ]);
    const dash = await getDashboardForMembership(1, 55);
    expect(dash.marking.datesByPhase.BASIC.length).toBeGreaterThan(0);
    expect(dash.marking.datesByPhase.BASIC.length).toBeLessThanOrEqual(MARKING_WINDOW_MAX_DATES);
    expect(dash.marking.provisional).toEqual({ BASIC: true, ADVANCED: true }); // no instructor-defined offered dates
    for (const d of dash.marking.datesByPhase.BASIC) {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      expect([1, 2, 3, 4, 5]).toContain(dow); // working days only
      const { SG_PUBLIC_HOLIDAYS } = await import("./sgHolidays");
      expect(SG_PUBLIC_HOLIDAYS).not.toContain(d); // no public holidays in the provisional window
    }
    expect(dash.marking.myMarks).toEqual([{ date: "2027-01-05", slot: "AM" }]);
    expect(dash.marking.eligibleDates[0]).toMatchObject({ phases: ["BASIC"], editable: true });
  });

  it("keeps a stored COMMON_FOUND phase editable", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith({ rounds: [{ phase: "BASIC", revision: 2, state: "COMMON_FOUND" }] })
    );
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(0);
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([{ phase: "BASIC", date: day("2027-01-05") }]);
    const dashboard = await getDashboardForMembership(1, 55);
    expect(dashboard.marking.eligibleDates).toEqual([
      { date: "2027-01-05", phases: ["BASIC"], editable: true },
    ]);
  });

  it("includes terminal-phase marks in the grid but makes those dates read-only", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith({
        phaseOpenings: [{ phase: "BASIC" }, { phase: "ADVANCED" }],
        rounds: [
          { phase: "BASIC", revision: 2, state: "CONFIRMED" },
          { phase: "ADVANCED", revision: 3, state: "COLLECTING" },
        ],
      })
    );
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(1);
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { phase: "BASIC", date: day("2027-01-05") },
      { phase: "ADVANCED", date: day("2027-01-06") },
    ]);
    prismaMock.phaseAvailability.findMany.mockResolvedValue([
      { phase: "BASIC", revision: 2, date: day("2027-01-05"), slot: "AM" },
    ]);
    const dashboard = await getDashboardForMembership(1, 55);
    expect(dashboard.marking.myMarks).toEqual([{ date: "2027-01-05", slot: "AM" }]);
    expect(dashboard.marking.eligibleDates).toEqual([
      { date: "2027-01-05", phases: [], editable: false },
      { date: "2027-01-06", phases: ["ADVANCED"], editable: true },
    ]);
    expect(dashboard.marking.lockedMarks).toEqual(["2027-01-05#AM"]);
  });

  it("uses instructor-defined offered dates as the marking universe when defined", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
    prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith());
    mockNoProposals();
    prismaMock.phaseAvailability.count.mockResolvedValue(0);
    const { MARKING_WINDOW_MAX_DATES } = await import("./getDashboardForMembership");
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { phase: "BASIC", date: day("2027-01-05") },
      { phase: "BASIC", date: day("2027-01-08") },
    ]);
    const dash = await getDashboardForMembership(1, 55);
    expect(dash.marking.datesByPhase.BASIC).toEqual(["2027-01-05", "2027-01-08"]);
    expect(dash.marking.provisional.BASIC).toBe(false);
    // Mixed phase (review standing note): defining BASIC's set must NOT
    // blank ADVANCED's board - ADVANCED falls back to the provisional
    // window per phase, matching what its mark API accepts.
    expect(dash.marking.provisional.ADVANCED).toBe(true);
    expect(dash.marking.datesByPhase.ADVANCED.length).toBeGreaterThan(0);
    expect(dash.marking.datesByPhase.ADVANCED.length).toBeLessThanOrEqual(MARKING_WINDOW_MAX_DATES);
    for (const d of dash.marking.datesByPhase.ADVANCED) {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      expect([1, 2, 3, 4, 5]).toContain(dow);
    }
  });

  it("cuts the provisional window at the end of the holiday list instead of guessing 2028", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-12-26T02:00:00Z")); // Sunday, Singapore
    try {
      const { getDashboardForMembership } = await import("./getDashboardForMembership");
      prismaMock.courseMembership.findUnique.mockResolvedValue({ id: 55, cohortId: 1 });
      prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith());
      mockNoProposals();
      prismaMock.phaseAvailability.count.mockResolvedValue(0);
      const d = await getDashboardForMembership(1, 55);
      const dates = d.marking.datesByPhase.BASIC;
      expect(dates).toEqual(["2027-12-27", "2027-12-28", "2027-12-29", "2027-12-30", "2027-12-31"]);
      expect(dates.some((x) => x >= "2028-01-01")).toBe(false);
      expect(d.marking.holidayListEndsAt).toBe("2027-12-31");
    } finally {
      vi.useRealTimers();
    }
  });
});
