import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseLesson: { findUnique: vi.fn() },
  courseMembership: { findFirst: vi.fn(), findMany: vi.fn() },
  lessonRequiredAttendee: { deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(async (arg: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const lesson = { id: 10, cohortId: 1, instructorId: 99 };

describe("setRequiredAttendeesHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects a non-instructor with FORBIDDEN", async () => {
    const { setRequiredAttendeesHandler } = await import("./setRequiredAttendees.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue(lesson);
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 55, cohortId: 1, userId: 7, role: "STUDENT" });

    await expect(
      setRequiredAttendeesHandler({
        ctx: { user: { id: 7 } as never },
        input: { lessonId: 10, membershipIds: [] },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects membership ids that are not OBSERVER memberships of the cohort", async () => {
    const { setRequiredAttendeesHandler } = await import("./setRequiredAttendees.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue(lesson);
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 50, cohortId: 1, userId: 99, role: "INSTRUCTOR" });
    prismaMock.courseMembership.findMany.mockResolvedValue([{ id: 61 }]); // one of two requested

    await expect(
      setRequiredAttendeesHandler({
        ctx: { user: { id: 99 } as never },
        input: { lessonId: 10, membershipIds: [61, 62] },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("replaces the required set with validated observer memberships", async () => {
    const { setRequiredAttendeesHandler } = await import("./setRequiredAttendees.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue(lesson);
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 50, cohortId: 1, userId: 99, role: "INSTRUCTOR" });
    prismaMock.courseMembership.findMany.mockResolvedValue([{ id: 61 }, { id: 62 }]);
    prismaMock.lessonRequiredAttendee.deleteMany.mockResolvedValue({ count: 1 });
    prismaMock.lessonRequiredAttendee.createMany.mockResolvedValue({ count: 2 });

    const result = await setRequiredAttendeesHandler({
      ctx: { user: { id: 99 } as never },
      input: { lessonId: 10, membershipIds: [61, 62] },
    });

    expect(result).toEqual({ count: 2 });
    expect(prismaMock.lessonRequiredAttendee.deleteMany).toHaveBeenCalledWith({ where: { lessonId: 10 } });
    expect(prismaMock.lessonRequiredAttendee.createMany).toHaveBeenCalledWith({
      data: [
        { lessonId: 10, membershipId: 61 },
        { lessonId: 10, membershipId: 62 },
      ],
    });
  });
});
