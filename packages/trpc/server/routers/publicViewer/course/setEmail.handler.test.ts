import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  courseMembership: { findFirst: vi.fn(), update: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const membership = {
  id: 55,
  cohortId: 1,
  role: "STUDENT",
  email: "old@example.com",
  emailConfirmedAt: new Date("2026-11-29T01:00:00Z"),
};
const liveLink = { id: 9, membershipId: 55, membership, revokedAt: null, expiresAt: null };

function happyPath() {
  prismaMock.courseParticipantLink.findUnique.mockResolvedValue(liveLink);
  prismaMock.courseParticipantLink.update.mockResolvedValue(liveLink);
  prismaMock.courseMembership.findFirst.mockResolvedValue(null); // no clash
}

describe("participantSetEmailHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("saves a new email lowercased and clears its confirmation", async () => {
    const { participantSetEmailHandler } = await import("./setEmail.handler");
    happyPath();
    prismaMock.courseMembership.update.mockResolvedValue({
      ...membership,
      email: "new@example.com",
      emailConfirmedAt: null,
    });
    const out = await participantSetEmailHandler({ input: { token: "tok", email: "New@Example.com" } });
    expect(prismaMock.courseMembership.update).toHaveBeenCalledWith({
      where: { id: 55 },
      data: { email: "new@example.com", emailConfirmedAt: null },
    });
    expect(out).toEqual({ email: "new@example.com", emailConfirmed: false });
  });

  it("keeps the confirmation when the same address is saved again", async () => {
    const { participantSetEmailHandler } = await import("./setEmail.handler");
    happyPath();
    prismaMock.courseMembership.update.mockResolvedValue(membership);
    const out = await participantSetEmailHandler({ input: { token: "tok", email: "old@example.com" } });
    const data = prismaMock.courseMembership.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("emailConfirmedAt");
    expect(out.emailConfirmed).toBe(true);
  });

  it("rejects an email another participant in the cohort already uses with CONFLICT", async () => {
    const { participantSetEmailHandler } = await import("./setEmail.handler");
    happyPath();
    prismaMock.courseMembership.findFirst.mockResolvedValue({ id: 99 });
    await expect(
      participantSetEmailHandler({ input: { token: "tok", email: "taken@example.com" } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown token with UNAUTHORIZED", async () => {
    const { participantSetEmailHandler } = await import("./setEmail.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(null);
    await expect(
      participantSetEmailHandler({ input: { token: "bad", email: "x@example.com" } })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
  });
});
