import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  courseMembership: { update: vi.fn() },
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

function linkWith(membership: object) {
  return { id: 9, membershipId: 55, membership: { id: 55, cohortId: 1, role: "STUDENT", ...membership }, revokedAt: null, expiresAt: null };
}

describe("participantConfirmEmailHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("stamps the confirmation on the saved address", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    const link = linkWith({ email: "me@example.com", emailConfirmedAt: null });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    prismaMock.courseMembership.update.mockResolvedValue({});
    const out = await participantConfirmEmailHandler({ input: { token: "tok" } });
    expect(prismaMock.courseMembership.update).toHaveBeenCalledWith({
      where: { id: 55 },
      data: { emailConfirmedAt: expect.any(Date) },
    });
    expect(out).toEqual({ email: "me@example.com", emailConfirmed: true });
  });

  it("is idempotent: an already-confirmed address is not restamped", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    const stamped = new Date("2026-11-29T01:00:00Z");
    const link = linkWith({ email: "me@example.com", emailConfirmedAt: stamped });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    const out = await participantConfirmEmailHandler({ input: { token: "tok" } });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
    expect(out.emailConfirmed).toBe(true);
  });

  it("rejects confirmation when no email is saved", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    const link = linkWith({ email: null, emailConfirmedAt: null });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    await expect(participantConfirmEmailHandler({ input: { token: "tok" } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(prismaMock.courseMembership.update).not.toHaveBeenCalled();
  });
});
