import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };

const instructor = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };
const member = {
  id: 55,
  cohortId: 1,
  role: "STUDENT",
  displayName: "Alice",
  email: "old@example.com",
  emailConfirmedAt: new Date("2026-11-29T01:00:00Z"),
  userId: null,
};

function asInstructor() {
  // requireInstructor's role lookup; the clash lookup is distinguished
  // by its NOT clause, so route on the query shape.
  prismaMock.courseMembership.findFirst.mockImplementation((args: { where?: { NOT?: unknown } }) =>
    Promise.resolve(args?.where?.NOT ? null : instructor)
  );
}

describe("updateParticipantHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects a non-instructor with FORBIDDEN and writes nothing", async () => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 1, role: "STUDENT" });
    await expect(
      updateParticipantHandler({ ctx, input: { cohortId: 1, membershipId: 55, displayName: "X" } })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
  });

  it("corrects the email and clears its confirmation", async () => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    asInstructor();
    prismaMock.courseMembership.findUnique.mockResolvedValue(member);
    prismaMock.courseMembership.update.mockResolvedValue({
      ...member,
      email: "new@example.com",
      emailConfirmedAt: null,
    });
    const out = await updateParticipantHandler({
      ctx,
      input: { cohortId: 1, membershipId: 55, email: "New@Example.com" },
    });
    expect(prismaMock.courseMembership.update).toHaveBeenCalledWith({
      where: { id: 55 },
      data: { email: "new@example.com", emailConfirmedAt: null },
    });
    expect(out.email).toBe("new@example.com");
    expect(out.emailConfirmed).toBe(false);
  });

  it("keeps the confirmation when the email is unchanged", async () => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    asInstructor();
    prismaMock.courseMembership.findUnique.mockResolvedValue(member);
    prismaMock.courseMembership.update.mockResolvedValue({ ...member, displayName: "Alicia" });
    const out = await updateParticipantHandler({
      ctx,
      input: { cohortId: 1, membershipId: 55, displayName: "Alicia", email: "old@example.com" },
    });
    const data = prismaMock.courseMembership.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("emailConfirmedAt");
    expect(out.emailConfirmed).toBe(true);
  });

  it("rejects an email already used by another participant of the same role with CONFLICT", async () => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    prismaMock.courseMembership.findFirst.mockImplementation((args: { where?: { NOT?: unknown } }) =>
      Promise.resolve(args?.where?.NOT ? { id: 99 } : instructor)
    );
    prismaMock.courseMembership.findUnique.mockResolvedValue(member);
    await expect(
      updateParticipantHandler({ ctx, input: { cohortId: 1, membershipId: 55, email: "taken@example.com" } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
  });

  it("refuses to edit an account-linked participant", async () => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    asInstructor();
    prismaMock.courseMembership.findUnique.mockResolvedValue({ ...member, userId: 42 });
    await expect(
      updateParticipantHandler({ ctx, input: { cohortId: 1, membershipId: 55, displayName: "X" } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
  });

  it("rejects a membership from another cohort with NOT_FOUND", async () => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    asInstructor();
    prismaMock.courseMembership.findUnique.mockResolvedValue({ ...member, cohortId: 2 });
    await expect(
      updateParticipantHandler({ ctx, input: { cohortId: 1, membershipId: 55, displayName: "X" } })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
