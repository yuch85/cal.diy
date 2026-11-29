import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseCohort: { findUnique: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const time = (s: string) => new Date(`1970-01-01T${s}:00.000Z`);

function cohortWith(lessons: unknown[]) {
  return {
    id: 1,
    name: "Angel Academy Jan 2027",
    timezone: "Asia/Singapore",
    phaseOpenings: [{ phase: "BASIC" }],
    lessons,
  };
}

function lessonRow(overrides: Record<string, unknown>) {
  return {
    id: 10,
    phase: "BASIC",
    position: 1,
    title: "Basic Day 1",
    schedule: { state: "COLLECTING", revision: 1, lockedDate: null, lockedStartTime: null, lockedEndTime: null },
    availabilities: [],
    ...overrides,
  };
}

describe("getDashboardForMembership", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("flags an unresponded lesson in an open phase as needing availability", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseCohort.findUnique.mockResolvedValue(cohortWith([lessonRow({})]));
    const d = await getDashboardForMembership(1, 55);
    expect(d.openPhases).toEqual(["BASIC"]);
    expect(d.attention).toHaveLength(1);
    expect(d.attention[0].state).toBe("NEEDS_AVAILABILITY");
    expect(d.scheduled).toHaveLength(0);
  });

  it("flags a lesson again after a reschedule bumps the revision", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith([
        lessonRow({
          schedule: { state: "COLLECTING", revision: 2, lockedDate: day("2027-01-12"), lockedStartTime: time("10:00"), lockedEndTime: time("11:30") },
          // marks exist only at the old revision
          availabilities: [{ revision: 1 }],
        }),
      ])
    );
    const d = await getDashboardForMembership(1, 55);
    expect(d.attention).toHaveLength(1);
    expect(d.attention[0].scheduleRevision).toBe(2);
    // the still-valid previous confirmed date stays visible during re-poll
    expect(d.attention[0].lockedDate).toBe("2027-01-12");
  });

  it("treats current-revision marks as responded, not attention", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith([lessonRow({ availabilities: [{ revision: 1 }] })])
    );
    const d = await getDashboardForMembership(1, 55);
    expect(d.attention).toHaveLength(0);
    expect(d.other).toHaveLength(1);
    expect(d.other[0].state).toBe("RESPONDED");
  });

  it("shows locked lessons as scheduled with date and times", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith([
        lessonRow({
          schedule: { state: "LOCKED", revision: 1, lockedDate: day("2027-01-05"), lockedStartTime: time("10:00"), lockedEndTime: time("11:30") },
        }),
      ])
    );
    const d = await getDashboardForMembership(1, 55);
    expect(d.scheduled).toHaveLength(1);
    expect(d.scheduled[0].lockedDate).toBe("2027-01-05");
    expect(d.scheduled[0].lockedStartTime).toBe("10:00");
    expect(d.scheduled[0].lockedEndTime).toBe("11:30");
    expect(d.attention).toHaveLength(0);
  });

  it("keeps lessons in unopened phases out of attention", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith([lessonRow({ id: 20, phase: "ADVANCED", position: 1, title: "Advanced 1" })])
    );
    const d = await getDashboardForMembership(1, 55);
    expect(d.attention).toHaveLength(0);
    expect(d.other[0].state).toBe("PHASE_NOT_OPEN");
  });

  it("does not treat availability marks as scheduled", async () => {
    const { getDashboardForMembership } = await import("./getDashboardForMembership");
    prismaMock.courseCohort.findUnique.mockResolvedValue(
      cohortWith([lessonRow({ availabilities: [{ revision: 1 }] })])
    );
    const d = await getDashboardForMembership(1, 55);
    expect(d.scheduled).toHaveLength(0);
  });
});
