import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn() },
  courseOutboxNotice: { findMany: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({ prisma: prismaMock, default: prismaMock }));

const ctx = { user: { id: 7 } };

describe("previewNotices", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("renders pending notices with a placeholder link; sends nothing, mints nothing", async () => {
    const { previewNoticesHandler } = await import("./previewNotices.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" });
    prismaMock.courseOutboxNotice.findMany.mockResolvedValue([
      {
        id: 5,
        kind: "CONFIRM_SUMMARY",
        payload: {
          phase: "BASIC",
          upcoming: [{ lessonId: 1, position: 1, title: "Foundations", date: "2027-01-05", startMin: 600, endMin: 690 }],
          heldCount: 0,
          cancelled: [],
        },
        membership: { displayName: "Alice", email: "alice@example.com" },
        cohort: { name: "Angel Academy", timezone: "Asia/Singapore" },
      },
    ]);
    const out = await previewNoticesHandler({ ctx, input: { cohortId: 1 } });
    expect(out).toHaveLength(1);
    expect(out[0].to).toBe("alice@example.com");
    expect(out[0].subject).toBe("Angel Academy: Basic phase dates confirmed");
    expect(out[0].text).toContain("<personal link issued at send time>");
    expect(out[0].text).toContain("Day 1: Foundations - 2027-01-05, 10:00-11:30");
  });

  it("is instructor-only", async () => {
    const { previewNoticesHandler } = await import("./previewNotices.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 2, cohortId: 1, userId: 7, role: "STUDENT" });
    await expect(previewNoticesHandler({ ctx, input: { cohortId: 1 } })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
