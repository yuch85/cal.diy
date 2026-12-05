import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseLesson: { findUnique: vi.fn() },
  courseMembership: { findFirst: vi.fn() },
  lessonAssignment: { update: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };
const instructorMembership = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };

describe("setAssignmentStatus", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("instructor marks a scheduled session HELD (delivered)", async () => {
    const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue({
      id: 10,
      cohortId: 1,
      assignment: { id: 100, status: "SCHEDULED" },
    });
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructorMembership);
    prismaMock.lessonAssignment.update.mockResolvedValue({ id: 100, status: "HELD" });
    const r = await setAssignmentStatusHandler({ ctx, input: { lessonId: 10, status: "HELD" } });
    expect(r.status).toBe("HELD");
    expect(prismaMock.lessonAssignment.update).toHaveBeenCalledWith({ where: { id: 100 }, data: { status: "HELD" } });
  });

  it("is reversible: a mis-marked session goes back to SCHEDULED", async () => {
    const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue({
      id: 10,
      cohortId: 1,
      length: 90,
      assignment: { id: 100, status: "HELD", startTime: new Date(Date.UTC(1970, 0, 1, 9)), endTime: new Date(Date.UTC(1970, 0, 1, 10, 30)) },
    });
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructorMembership);
    prismaMock.lessonAssignment.update.mockResolvedValue({ id: 100, status: "SCHEDULED" });
    const r = await setAssignmentStatusHandler({ ctx, input: { lessonId: 10, status: "SCHEDULED" } });
    expect(r.status).toBe("SCHEDULED");
  });

  it("refuses to restore a cancelled item whose length was edited (old end must not revive)", async () => {
    const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue({
      id: 10,
      cohortId: 1,
      length: 120,
      assignment: { id: 100, status: "CANCELLED", startTime: new Date(Date.UTC(1970, 0, 1, 9)), endTime: new Date(Date.UTC(1970, 0, 1, 10, 30)) },
    });
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructorMembership);
    await expect(setAssignmentStatusHandler({ ctx, input: { lessonId: 10, status: "SCHEDULED" } })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.lessonAssignment.update).not.toHaveBeenCalled();
  });

  it("rejects a non-instructor", async () => {
    const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue({
      id: 10,
      cohortId: 1,
      assignment: { id: 100, status: "SCHEDULED" },
    });
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 55, cohortId: 1, userId: 7, role: "STUDENT" });
    await expect(setAssignmentStatusHandler({ ctx, input: { lessonId: 10, status: "HELD" } })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(prismaMock.lessonAssignment.update).not.toHaveBeenCalled();
  });

  it("rejects a lesson with no scheduled session", async () => {
    const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue({ id: 10, cohortId: 1, assignment: null });
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructorMembership);
    await expect(setAssignmentStatusHandler({ ctx, input: { lessonId: 10, status: "HELD" } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("unknown lesson is NOT_FOUND", async () => {
    const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
    prismaMock.courseLesson.findUnique.mockResolvedValue(null);
    await expect(setAssignmentStatusHandler({ ctx, input: { lessonId: 999, status: "HELD" } })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
