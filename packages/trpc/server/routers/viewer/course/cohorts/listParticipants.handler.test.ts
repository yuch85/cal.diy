import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn(), findMany: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };

describe("listParticipantsHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects a non-instructor with FORBIDDEN", async () => {
    const { listParticipantsHandler } = await import("./listParticipants.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "STUDENT" });
    await expect(listParticipantsHandler({ ctx, input: { cohortId: 1 } })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(prismaMock.courseMembership.findMany).not.toHaveBeenCalled();
  });

  it("returns the roster with confirmation and account-link state the instructor can act on", async () => {
    const { listParticipantsHandler } = await import("./listParticipants.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "INSTRUCTOR" });
    prismaMock.courseMembership.findMany.mockResolvedValue([
      {
        id: 1,
        displayName: "Teo",
        email: "instructor@example.com",
        emailConfirmedAt: null,
        role: "INSTRUCTOR",
        userId: 7,
      },
      {
        id: 55,
        displayName: "Alice",
        email: "alice@example.com",
        emailConfirmedAt: new Date("2026-11-29T01:00:00Z"),
        role: "STUDENT",
        userId: null,
      },
      {
        id: 56,
        displayName: "Bob",
        email: null,
        emailConfirmedAt: null,
        role: "OBSERVER",
        userId: null,
      },
    ]);
    const out = await listParticipantsHandler({ ctx, input: { cohortId: 1 } });
    expect(out.cohortId).toBe(1);
    expect(out.participants).toEqual([
      {
        membershipId: 1,
        displayName: "Teo",
        email: "instructor@example.com",
        emailConfirmed: false,
        role: "INSTRUCTOR",
        accountLinked: true,
      },
      {
        membershipId: 55,
        displayName: "Alice",
        email: "alice@example.com",
        emailConfirmed: true,
        role: "STUDENT",
        accountLinked: false,
      },
      {
        membershipId: 56,
        displayName: "Bob",
        email: null,
        emailConfirmed: false,
        role: "OBSERVER",
        accountLinked: false,
      },
    ]);
  });
});
