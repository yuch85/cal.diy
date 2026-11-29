import { afterEach, describe, expect, it, vi } from "vitest";

const prismaMock = {
  courseMembership: { findFirst: vi.fn() },
  courseCohort: { findUnique: vi.fn() },
  phaseSchedulingRound: { upsert: vi.fn(), updateMany: vi.fn() },
  phaseOfferedDate: { deleteMany: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(async (arg: unknown, _opts?: unknown) => {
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
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 }); // CAS passes
    prismaMock.phaseOfferedDate.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.phaseOfferedDate.createMany.mockResolvedValue({ count: 2 });
    const r = await setOfferedDatesHandler({
      ctx,
      input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05", "2027-01-06"] },
    });
    expect(r.dates).toEqual(["2027-01-05", "2027-01-06"]);
    expect(prismaMock.phaseOfferedDate.createMany).toHaveBeenCalled();
    // CAS returns the round to COLLECTING inside the transaction
    expect(prismaMock.phaseSchedulingRound.updateMany).toHaveBeenCalledWith({
      where: { id: 3, revision: 1, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
      data: { state: "COLLECTING" },
    });
  });

  it("maps a P2034 serialization failure to CONFLICT (concurrent offered-set edit)", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.$transaction.mockRejectedValueOnce(Object.assign(new Error("Serialization failure"), { code: "P2034" }));
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05"] } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.phaseOfferedDate.deleteMany).not.toHaveBeenCalled();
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

  it("rejects Singapore public holidays (YC, 29 Nov 2026: exclude SG PHs)", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2026-12-25"] } }) // Christmas, Friday
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("public holidays") });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-02-08"] } }) // CNY observed Monday, inside cohort horizon
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prismaMock.phaseOfferedDate.createMany).not.toHaveBeenCalled();
  });

  it("rejects a date past the holiday list (2028) with an explicit message, writes nothing", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2028-01-03"] } }) // a Monday
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("has not been updated past 2027") });
    expect(prismaMock.phaseOfferedDate.createMany).not.toHaveBeenCalled();
  });

  it("locks the offered set once the round is CONFIRMED (CAS conflict)", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "CONFIRMED" });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 0 }); // CAS: CONFIRMED matches nothing
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05"] } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(prismaMock.phaseOfferedDate.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects an empty dates array - a defined set is never empty", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: [] } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC" } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(prismaMock.phaseOfferedDate.deleteMany).not.toHaveBeenCalled();
  });

  it("clear: true explicitly removes the set (return to provisional)", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue(instructor);
    prismaMock.courseCohort.findUnique.mockResolvedValue({ id: 1, timezone: "Asia/Singapore" });
    prismaMock.phaseSchedulingRound.upsert.mockResolvedValue({ id: 3, revision: 1, state: "COLLECTING" });
    prismaMock.phaseSchedulingRound.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.phaseOfferedDate.deleteMany.mockResolvedValue({ count: 3 });
    const r = await setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", clear: true } });
    expect(r.cleared).toBe(true);
    expect(r.dates).toEqual([]);
    expect(prismaMock.phaseOfferedDate.deleteMany).toHaveBeenCalled();
    expect(prismaMock.phaseOfferedDate.createMany).not.toHaveBeenCalled();
  });

  it("is instructor-only", async () => {
    const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
    prismaMock.courseMembership.findFirst.mockResolvedValue({ ...instructor, role: "STUDENT" });
    await expect(
      setOfferedDatesHandler({ ctx, input: { cohortId: 1, phase: "BASIC", dates: ["2027-01-05"] } })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
