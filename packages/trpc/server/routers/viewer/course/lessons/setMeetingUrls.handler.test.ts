import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn() },
  courseLesson: { findMany: vi.fn(), updateMany: vi.fn() },
};
vi.mock("@calcom/prisma", () => ({ prisma: prismaMock, default: prismaMock }));

const ctx = { user: { id: 7 } };
const instructor = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };

describe("setMeetingUrls", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("writes only the explicitly selected lessons, scoped to the cohort", async () => {
    const { setMeetingUrlsHandler } = await import("./setMeetingUrls.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseLesson.findMany.mockResolvedValue([{ id: 10 }, { id: 11 }]);
    prismaMock.courseLesson.updateMany.mockResolvedValue({ count: 2 });
    const r = await setMeetingUrlsHandler({
      ctx,
      input: { cohortId: 1, lessonIds: [10, 11, 10], meetingUrl: "https://meet.example.com/abc" },
    });
    expect(prismaMock.courseLesson.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [10, 11] }, cohortId: 1 },
      data: { meetingUrl: "https://meet.example.com/abc" },
    });
    expect(r.updated).toBe(2);
  });

  it("null clears the selected lessons only", async () => {
    const { setMeetingUrlsHandler } = await import("./setMeetingUrls.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseLesson.findMany.mockResolvedValue([{ id: 10 }]);
    prismaMock.courseLesson.updateMany.mockResolvedValue({ count: 1 });
    await setMeetingUrlsHandler({ ctx, input: { cohortId: 1, lessonIds: [10], meetingUrl: null } });
    expect(prismaMock.courseLesson.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [10] }, cohortId: 1 },
      data: { meetingUrl: null },
    });
  });

  it("writes nothing if any selected lesson is outside the cohort", async () => {
    const { setMeetingUrlsHandler } = await import("./setMeetingUrls.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseLesson.findMany.mockResolvedValue([{ id: 10 }]);
    await expect(
      setMeetingUrlsHandler({ ctx, input: { cohortId: 1, lessonIds: [10, 99], meetingUrl: "https://x.example.com/m" } })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(prismaMock.courseLesson.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a non-instructor", async () => {
    const { setMeetingUrlsHandler } = await import("./setMeetingUrls.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...instructor, role: "STUDENT" });
    await expect(
      setMeetingUrlsHandler({ ctx, input: { cohortId: 1, lessonIds: [10], meetingUrl: "https://x.example.com/m" } })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prismaMock.courseLesson.updateMany).not.toHaveBeenCalled();
  });

  it("schema accepts http(s) only, no credentials", async () => {
    const { ZSetMeetingUrlsInputSchema: S } = await import("./setMeetingUrls.schema");
    const ok = (u: string | null) => S.safeParse({ cohortId: 1, lessonIds: [1], meetingUrl: u }).success;
    expect(ok("https://meet.example.com/a?b=1")).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok("javascript:alert(1)")).toBe(false);
    expect(ok("ftp://x.example.com/a")).toBe(false);
    expect(ok("https://user:pw@x.example.com/a")).toBe(false);
    expect(ok("not a url")).toBe(false);
  });
});
