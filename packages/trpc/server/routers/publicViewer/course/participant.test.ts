import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  courseLesson: { findUnique: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn() },
  lessonSchedule: { findUnique: vi.fn(), create: vi.fn() },
  lessonAvailability: { deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(async (arg: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const membership = { id: 55, cohortId: 1, role: "STUDENT" };
const liveLink = { id: 9, membershipId: 55, membership, revokedAt: null, expiresAt: null };

function happyPath() {
  prismaMock.courseParticipantLink.findUnique.mockResolvedValue(liveLink);
  prismaMock.courseParticipantLink.update.mockResolvedValue(liveLink);
  prismaMock.courseLesson.findUnique.mockResolvedValue({ id: 10, cohortId: 1, phase: "BASIC" });
  prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1 });
  prismaMock.lessonSchedule.findUnique.mockResolvedValue({ id: 3, revision: 2 });
  prismaMock.lessonAvailability.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.lessonAvailability.createMany.mockResolvedValue({ count: 1 });
}

const input = { token: "tok", lessonId: 10, windows: [{ date: "2027-01-05" }] };

describe("participant link flow", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("rejects an unknown token", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(null);
    await expect(participantSetAvailabilityHandler({ input })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(prismaMock.lessonAvailability.createMany).not.toHaveBeenCalled();
  });

  it("rejects a revoked link", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue({ ...liveLink, revokedAt: new Date() });
    await expect(participantSetAvailabilityHandler({ input })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("rejects an expired link", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue({
      ...liveLink,
      expiresAt: new Date(Date.now() - 1000),
    });
    await expect(participantSetAvailabilityHandler({ input })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("rejects a lesson outside the participant's cohort (NOT_FOUND, no leak)", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(liveLink);
    prismaMock.courseParticipantLink.update.mockResolvedValue(liveLink);
    prismaMock.courseLesson.findUnique.mockResolvedValue({ id: 77, cohortId: 2, phase: "BASIC" });
    await expect(
      participantSetAvailabilityHandler({ input: { ...input, lessonId: 77 } })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(prismaMock.lessonAvailability.createMany).not.toHaveBeenCalled();
  });

  it("records availability against the durable membership at the current revision", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    const result = await participantSetAvailabilityHandler({ input });
    expect(result).toEqual({ count: 1 });
    const rows = prismaMock.lessonAvailability.createMany.mock.calls[0][0].data;
    expect(rows[0].membershipId).toBe(55);
    expect(rows[0].revision).toBe(2);
    expect(prismaMock.courseParticipantLink.update).toHaveBeenCalled();
  });
});
