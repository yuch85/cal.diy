import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  courseMembership: { updateMany: vi.fn(), findUnique: vi.fn() },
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

  it("stamps the confirmation with a compare-and-set on the seen address", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    const link = linkWith({ email: "me@example.com", emailConfirmedAt: null });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    prismaMock.courseMembership.updateMany.mockResolvedValue({ count: 1 });
    const out = await participantConfirmEmailHandler({ input: { token: "tok", email: "me@example.com" } });
    expect(prismaMock.courseMembership.updateMany).toHaveBeenCalledWith({
      where: { id: 55, email: "me@example.com", emailConfirmedAt: null },
      data: { emailConfirmedAt: expect.any(Date) },
    });
    expect(prismaMock.courseMembership.findUnique).not.toHaveBeenCalled();
    expect(out).toEqual({ email: "me@example.com", emailConfirmed: true });
  });

  it("is idempotent: an already-confirmed address is not restamped", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    const stamped = new Date("2026-11-29T01:00:00Z");
    const link = linkWith({ email: "me@example.com", emailConfirmedAt: stamped });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    // The conditional write matches nothing because it is already
    // stamped; the classifying re-read finds the same address and the
    // original timestamp is returned untouched.
    prismaMock.courseMembership.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.courseMembership.findUnique.mockResolvedValue({ email: "me@example.com", emailConfirmedAt: stamped });
    const out = await participantConfirmEmailHandler({ input: { token: "tok", email: "me@example.com" } });
    expect(prismaMock.courseMembership.updateMany).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ email: "me@example.com", emailConfirmed: true });
  });

  it("rejects confirmation when no email is saved", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    const link = linkWith({ email: null, emailConfirmedAt: null });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    prismaMock.courseMembership.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.courseMembership.findUnique.mockResolvedValue({ email: null, emailConfirmedAt: null });
    await expect(
      participantConfirmEmailHandler({ input: { token: "tok", email: "me@example.com" } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("never lands a confirmation on an address changed after the page loaded", async () => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    // The participant saw me@example.com; a concurrent setEmail saved
    // new@example.com before the confirm write arrived.
    const link = linkWith({ email: "new@example.com", emailConfirmedAt: null });
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(link);
    prismaMock.courseParticipantLink.update.mockResolvedValue(link);
    prismaMock.courseMembership.updateMany.mockResolvedValue({ count: 0 });
    prismaMock.courseMembership.findUnique.mockResolvedValue({ email: "new@example.com", emailConfirmedAt: null });
    await expect(
      participantConfirmEmailHandler({ input: { token: "tok", email: "me@example.com" } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    // The atomic filter carried the SEEN address, so the concurrent
    // address stayed unconfirmed.
    expect(prismaMock.courseMembership.updateMany).toHaveBeenCalledWith({
      where: { id: 55, email: "me@example.com", emailConfirmedAt: null },
      data: { emailConfirmedAt: expect.any(Date) },
    });
  });
});
