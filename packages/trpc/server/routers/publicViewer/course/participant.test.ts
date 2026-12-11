import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseParticipantLink: { findUnique: vi.fn(), update: vi.fn() },
  coursePhaseOpening: { findUnique: vi.fn(), findMany: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  phaseSchedulingRound: { upsert: vi.fn(), updateMany: vi.fn() },
  phaseAvailability: { findMany: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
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
  prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 2, state: "COLLECTING" });
  prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.coursePhaseOpening.findMany.mockResolvedValue([{ phase: "BASIC" }]);
  prismaMock.phaseAvailability.findMany.mockResolvedValue([]);
  prismaMock.phaseAvailability.deleteMany.mockResolvedValue({ count: 1 });
  prismaMock.phaseAvailability.createMany.mockResolvedValue({ count: 2 });
  prismaMock.phaseOfferedDate.findMany.mockResolvedValue([]); // no instructor-defined set: marking open
  prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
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

  it("rejects weekend and past marks even with no offered set defined (review BLOCK)", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    await expect(
      participantSetAvailabilityHandler({
        input: { ...input, marks: [{ date: "2027-01-02", slot: "AM" as const }] },
      }) // Saturday
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      participantSetAvailabilityHandler({
        input: { ...input, marks: [{ date: "2020-01-06", slot: "AM" as const }] },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseAvailability.createMany).not.toHaveBeenCalled();
  });

  it("diffs marks inside the offered set and preserves out-of-set marks", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { phase: "BASIC", date: new Date("2027-01-05T00:00:00.000Z") },
      { phase: "BASIC", date: new Date("2027-01-06T00:00:00.000Z") },
    ]);
    const storedMarks = [
      {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "AM",
      },
      {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "PM",
      },
      {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-06T00:00:00.000Z"),
        slot: "PM",
      },
      {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-07T00:00:00.000Z"),
        slot: "PM",
      },
      {
        cohortId: 2,
        phase: "BASIC",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "PM",
      },
      {
        cohortId: 1,
        phase: "ADVANCED",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "PM",
      },
      {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 56,
        revision: 2,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "PM",
      },
      {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 55,
        revision: 1,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "PM",
      },
    ];
    prismaMock.phaseAvailability.findMany = vi.fn(
      async ({
        where,
      }: {
        where: {
          cohortId: number;
          membershipId: number;
          phase?: string;
          revision?: number;
          OR?: { phase: string; revision: number }[];
        };
      }) =>
        storedMarks.filter(
          (mark) =>
            mark.cohortId === where.cohortId &&
            mark.membershipId === where.membershipId &&
            (where.OR
              ? where.OR.some((item) => item.phase === mark.phase && item.revision === mark.revision)
              : mark.phase === where.phase && mark.revision === where.revision)
        )
    );
    prismaMock.phaseAvailability.deleteMany.mockImplementation(
      async ({ where }: { where: Record<string, any> }) => {
        const deleted = storedMarks.filter(
          (mark) =>
            mark.cohortId === where.cohortId &&
            mark.membershipId === where.membershipId &&
            mark.phase === where.phase &&
            mark.revision === where.revision &&
            mark.date.getTime() === where.date.getTime() &&
            mark.slot === where.slot
        );
        for (const mark of deleted) storedMarks.splice(storedMarks.indexOf(mark), 1);
        return { count: deleted.length };
      }
    );
    prismaMock.phaseAvailability.createMany.mockImplementation(
      async ({ data }: { data: typeof storedMarks }) => {
        storedMarks.push(...data);
        return { count: data.length };
      }
    );

    const result = await participantSetAvailabilityHandler({
      input: {
        ...input,
        marks: [
          { date: "2027-01-05", slot: "AM" as const },
          { date: "2027-01-06", slot: "PM" as const },
          { date: "2027-01-06", slot: "AM" as const },
        ],
      },
    });

    expect(result).toEqual({ count: 3 });
    expect(
      storedMarks
        .map(({ cohortId, phase, membershipId, revision, date, slot }) => [
          cohortId,
          phase,
          membershipId,
          revision,
          date.toISOString().slice(0, 10),
          slot,
        ])
        .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
    ).toEqual(
      [
        [1, "BASIC", 55, 2, "2027-01-05", "AM"],
        [1, "BASIC", 55, 2, "2027-01-06", "AM"],
        [1, "BASIC", 55, 2, "2027-01-06", "PM"],
        [1, "BASIC", 55, 2, "2027-01-07", "PM"],
        [2, "BASIC", 55, 2, "2027-01-05", "PM"],
        [1, "ADVANCED", 55, 2, "2027-01-05", "PM"],
        [1, "BASIC", 56, 2, "2027-01-05", "PM"],
        [1, "BASIC", 55, 1, "2027-01-05", "PM"],
      ].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
    );
    expect(prismaMock.phaseAvailability.deleteMany).toHaveBeenCalledWith({
      where: {
        cohortId: 1,
        phase: "BASIC",
        membershipId: 55,
        revision: 2,
        date: new Date("2027-01-05T00:00:00.000Z"),
        slot: "PM",
      },
    });
  });

  it("validates against the offered dates read with the save transaction", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    let inTransaction = false;
    let offeredReadInTransaction = false;
    prismaMock.phaseOfferedDate.findMany.mockImplementation(async ({ phase }: { phase?: string }) => {
      if (inTransaction) {
        offeredReadInTransaction = true;
        return [{ phase: "BASIC", date: new Date("2027-01-05T00:00:00.000Z") }];
      }
      // This is what a stale pre-transaction read would have seen.
      return [
        { phase: "BASIC", date: new Date("2027-01-05T00:00:00.000Z") },
        { phase: "BASIC", date: new Date("2027-01-06T00:00:00.000Z") },
      ];
    });
    prismaMock.$transaction.mockImplementation(async (arg: unknown) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      inTransaction = true;
      try {
        return await (arg as (p: typeof prismaMock) => Promise<unknown>)(prismaMock);
      } finally {
        inTransaction = false;
      }
    });

    await expect(
      participantSetAvailabilityHandler({
        input: { ...input, marks: [{ date: "2027-01-06", slot: "AM" as const }] },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(offeredReadInTransaction).toBe(true);
    expect(prismaMock.phaseAvailability.createMany).not.toHaveBeenCalled();
  });

  it("rejects marks outside the instructor-defined offered set", async () => {
    const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
    happyPath();
    prismaMock.phaseOfferedDate.findMany.mockResolvedValue([
      { phase: "BASIC", date: new Date("2027-01-05T00:00:00Z") },
    ]);
    await expect(
      participantSetAvailabilityHandler({
        input: { ...input, marks: [{ date: "2027-01-06", slot: "AM" as const }] },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // control: a mark inside the set writes
    await participantSetAvailabilityHandler({
      input: { ...input, marks: [{ date: "2027-01-05", slot: "AM" as const }] },
    });
    expect(prismaMock.phaseAvailability.createMany).toHaveBeenCalled();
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
