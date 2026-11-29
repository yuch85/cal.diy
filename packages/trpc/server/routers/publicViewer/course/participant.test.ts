import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn() },
  phaseSchedulingRound: { upsert: vi.fn() },
  phaseAvailability: { deleteMany: vi.fn(), createMany: vi.fn() },
  phaseOfferedDate: { findMany: vi.fn() },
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
  prismaMock.coursePhaseOpening.findUnique.mockResolvedValue({ id: 1 });
  prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 2 });
  prismaMock.phaseAvailability.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.phaseAvailability.createMany.mockResolvedValue({ count: 2 });
  prismaMock.phaseOfferedDate.findMany.mockResolvedValue([]); // no instructor-defined set: marking open
}

const input = {
  token: "tok",
  phase: "BASIC" as const,
  marks: [
    { date: "2027-01-05", slot: "AM" as const },
    { date: "2027-01-05", slot: "PM" as const },
  ],
};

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
    expect(prismaMock.phaseAvailability.createMany).not.toHaveBeenCalled();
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

  it("rejects a closed phase", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    prismaMock.courseParticipantLink.findUnique.mockResolvedValue(liveLink);
    prismaMock.courseParticipantLink.update.mockResolvedValue(liveLink);
    prismaMock.coursePhaseOpening.findUnique.mockResolvedValue(null);
    await expect(participantSetAvailabilityHandler({ input })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(prismaMock.phaseAvailability.createMany).not.toHaveBeenCalled();
  });

  it("records marks against the durable membership at the current revision", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    const result = await participantSetAvailabilityHandler({ input });
    expect(result).toEqual({ count: 2 });
    const rows = prismaMock.phaseAvailability.createMany.mock.calls[0][0].data;
    expect(rows[0].membershipId).toBe(55);
    expect(rows[0].revision).toBe(2);
    expect(rows[0].slot).toBe("AM");
    expect(prismaMock.courseParticipantLink.update).toHaveBeenCalled();
  });

  it("rejects duplicate marks in one submission", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    await expect(
      participantSetAvailabilityHandler({
        input: { ...input, marks: [input.marks[0], input.marks[0]] },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseAvailability.createMany).not.toHaveBeenCalled();
  });
});
