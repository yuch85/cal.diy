import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn() },
  coursePhaseOpening: { upsert: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };

describe("openPhaseHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects a non-instructor with FORBIDDEN", async () => {
    const { openPhaseHandler } = await import("./openPhase.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "STUDENT" });
    await expect(openPhaseHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(prismaMock.coursePhaseOpening.upsert).not.toHaveBeenCalled();
  });

  it("upserts the opening for the instructor (idempotent re-open)", async () => {
    const { openPhaseHandler } = await import("./openPhase.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "INSTRUCTOR" });
    const opening = { id: 9, cohortId: 1, phase: "BASIC", openedById: 7 };
    prismaMock.coursePhaseOpening.upsert.mockResolvedValue(opening);
    const result = await openPhaseHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } });
    expect(result).toBe(opening);
    expect(prismaMock.coursePhaseOpening.upsert).toHaveBeenCalledWith({
      where: { cohortId_phase: { cohortId: 1, phase: "BASIC" } },
      create: { cohortId: 1, phase: "BASIC", openedById: 7 },
      update: {},
    });
  });
});
