import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseLesson: { findUnique: vi.fn() },
  courseMembership: { findFirst: vi.fn() },
  lessonSchedule: { findUnique: vi.fn(), create: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn() },
  lessonAvailability: { deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(async (arg: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const lesson = { id: 10, cohortId: 1, instructorId: 99, phase: "BASIC" };
const studentMembership = { id: 55, cohortId: 1, userId: 7, role: "STUDENT" };

function happyPathFixtures() {
  prismaMock.courseLesson.findUnique.mockResolvedValue(lesson);
  prismaMock.courseMembership.findFirst.mockResolvedValue(studentMembership);
  prismaMock.lessonSchedule.findUnique.mockResolvedValue({ id: 3, lessonId: 10, revision: 2 });
  prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1, cohortId: 1, phase: "BASIC" });
  prismaMock.lessonAvailability.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.lessonAvailability.createMany.mockResolvedValue({ count: 2 });
}

describe("setMineHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects a non-member with FORBIDDEN", async () => {
    const { setMineHandler } = await import("./setMine.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue(lesson);
    prismaMock.courseMembership.findFirst.mockResolvedValue(null);

    await expect(
      setMineHandler({
        ctx: { user: { id: 7 } as never },
        input: { lessonId: 10, windows: [] },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects combining a whole-day mark with a timed window on the same date", async () => {
    const { setMineHandler } = await import("./setMine.handler");
    happyPathFixtures();

    await expect(
      setMineHandler({
        ctx: { user: { id: 7 } as never },
        input: {
          lessonId: 10,
          windows: [{ date: "2026-12-01" }, { date: "2026-12-01", startTime: "10:00", endTime: "11:30" }],
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("allows multiple timed windows on the same date and scopes replace to the current revision", async () => {
    const { setMineHandler } = await import("./setMine.handler");
    happyPathFixtures();

    const result = await setMineHandler({
      ctx: { user: { id: 7 } as never },
      input: {
        lessonId: 10,
        windows: [
          { date: "2026-12-01", startTime: "10:00", endTime: "11:30" },
          { date: "2026-12-01", startTime: "15:00", endTime: "16:30" },
        ],
      },
    });

    expect(result).toEqual({ count: 2 });
    expect(prismaMock.lessonAvailability.deleteMany).toHaveBeenCalledWith({
      where: { lessonId: 10, membershipId: 55, revision: 2 },
    });
    const createManyArg = prismaMock.lessonAvailability.createMany.mock.calls[0][0];
    expect(createManyArg.data).toHaveLength(2);
    expect(createManyArg.data[0]).toMatchObject({ lessonId: 10, membershipId: 55, revision: 2 });
  });

  it("rejects availability for a lesson whose phase is not open", async () => {
    const { setMineHandler } = await import("./setMine.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue(lesson);
    prismaMock.courseMembership.findFirst.mockResolvedValue(studentMembership);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue(null);
    await expect(
      setMineHandler({ ctx: { user: { id: 7 } }, input: { lessonId: 10, windows: [{ date: "2027-01-05" }] } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.lessonAvailability.createMany).not.toHaveBeenCalled();
  });
});
