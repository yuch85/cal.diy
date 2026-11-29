import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  phaseSchedulingRound: { upsert: vi.fn() },
  phaseOfferedDate: { deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(async (arg: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (p: typeof prismaMock) => unknown)(prismaMock);
  }),
};

vi.mock("@calcom/prisma", () => ({
  prisma: prismaMock,
  default: prismaMock,
}));

const ctx = { user: { id: 7 } };
const instructor = { id: 1, cohortId: 1, userId: 7, role: "INSTRUCTOR" };

describe("setOfferedDates", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("replaces the offered set while COLLECTING", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.phaseOfferedDate.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.phaseOfferedDate.createMany.mockResolvedValue({ count: 2 });
    const r = await setOfferedDatesHandler({
      ctx,
      input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05", "2027-01-06"] },
    });
    expect(r.dates).toEqual(["2027-01-05", "2027-01-06"]);
    expect(prismaMock.phaseOfferedDate.createMany).toHaveBeenCalled();
  });

  it("rejects weekends and past dates", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-03"] } }) // Saturday
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2020-01-06"] } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseOfferedDate.createMany).not.toHaveBeenCalled();
  });

  it("locks the offered set once the round is CONFIRMED", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "CONFIRMED" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05"] } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("is instructor-only", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...instructor, role: "STUDENT" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05"] } })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
