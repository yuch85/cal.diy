// @vitest-environment node
// Real Postgres proof for the shared availability transaction. Skipped unless
// COURSE_REAL_DB=1 and DATABASE_URL is a migrated scratch database.
import { afterAll, describe, expect, it } from "vitest";
import prisma from "@calcom/prisma";
import { setAvailabilityForMembership } from "./setPhaseAvailabilityForMembership";
import { setOfferedDatesHandler } from "../cohorts/setOfferedDates.handler";
import { isWorkingDay } from "./sgHolidays";
import { hashParticipantToken } from "./tokens";
import { participantSetAvailabilityHandler } from "../../../publicViewer/course/setAvailability.handler";
import process from "node:process";

const run = process.env.COURSE_REAL_DB === "1";
const tag = `sg${Date.now()}`;
const cohortIds: number[] = [];
const userIds: number[] = [];
let fixtureCounter = 0;
type Phase = "BASIC" | "ADVANCED";
const dbDate = (date: string) => new Date(`${date}T00:00:00.000Z`);
function futureWorkingDays(count: number) {
  const dates: string[] = [];
  for (let i = 1; dates.length < count && i < 1500; i++) {
    const date = new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
    if (isWorkingDay(date)) dates.push(date);
  }
  return dates;
}

async function fixture(phases: Phase[] = ["BASIC", "ADVANCED"]) {
  const fixtureTag = `${tag}-${++fixtureCounter}`;
  const user = await prisma.user.create({
    data: { email: `${fixtureTag}@example.test`, username: fixtureTag },
  });
  userIds.push(user.id);
  const cohort = await prisma.courseCohort.create({
    data: { name: `${tag} cohort`, timezone: "Asia/Singapore" },
  });
  const cohortId = cohort.id;
  cohortIds.push(cohortId);
  await prisma.courseMembership.create({
    data: { cohortId, displayName: "Instructor", role: "INSTRUCTOR", userId: user.id },
  });
  const membership = await prisma.courseMembership.create({
    data: { cohortId, displayName: "Student", role: "STUDENT", email: `${fixtureTag}-student@example.test` },
  });
  for (const phase of phases) {
    await prisma.coursePhaseOpening.create({ data: { cohortId, phase, openedById: user.id } });
    await prisma.phaseSchedulingRound.create({ data: { cohortId, phase, revision: 1, state: "COLLECTING" } });
  }
  const token = `realdb-${fixtureTag}`;
  await prisma.courseParticipantLink.create({
    data: { membershipId: membership.id, tokenHash: hashParticipantToken(token) },
  });
  return { user, cohort, membership, cohortId, membershipId: membership.id, token, fixtureTag };
}

async function rows(cohortId: number, membershipId: number) {
  return prisma.phaseAvailability.findMany({
    where: { cohortId, membershipId },
    orderBy: [{ phase: "asc" }, { date: "asc" }, { slot: "asc" }],
    select: { phase: true, revision: true, date: true, slot: true },
  });
}

describe.skipIf(!run)("student single-grid availability (real Postgres)", () => {
  afterAll(async () => {
    if (cohortIds.length) await prisma.courseCohort.deleteMany({ where: { id: { in: cohortIds } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  it("adds to every eligible phase, removes hidden out-of-set rows, and repeats idempotently", async () => {
    const X = await fixture();
    const [day, other] = futureWorkingDays(2);
    const ctx = { user: { id: X.user.id } } as never;
    await setOfferedDatesHandler({
      ctx,
      input: { cohortId: X.cohortId, phase: "BASIC", dates: [day, other] },
    } as never);
    await setOfferedDatesHandler({
      ctx,
      input: { cohortId: X.cohortId, phase: "ADVANCED", dates: [day] },
    } as never);
    const save = (date: string, slot: "AM" | "PM", op: "add" | "remove") =>
      participantSetAvailabilityHandler({
        input: { token: X.token, changes: [{ date, slot, op }] } as never,
      });
    await save(day, "AM", "add");
    expect(
      (await rows(X.cohortId, X.membershipId)).map((row) => [
        row.phase,
        row.date.toISOString().slice(0, 10),
        row.slot,
      ])
    ).toEqual([
      ["BASIC", day, "AM"],
      ["ADVANCED", day, "AM"],
    ]);
    await save(day, "AM", "add");
    expect(
      (await rows(X.cohortId, X.membershipId)).filter((row) => row.date.toISOString().slice(0, 10) === day)
    ).toHaveLength(2);
    await save(day, "AM", "remove");
    expect(
      (await rows(X.cohortId, X.membershipId)).some((row) => row.date.toISOString().slice(0, 10) === day)
    ).toBe(false);
    // Advanced has a hidden out-of-set mark on a date exposed by Basic.
    await prisma.phaseAvailability.create({
      data: {
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        phase: "ADVANCED",
        revision: 1,
        date: dbDate(other),
        slot: "PM",
      },
    });
    await save(other, "AM", "add");
    await save(other, "PM", "remove");
    expect(
      (await rows(X.cohortId, X.membershipId)).some(
        (row) => row.date.toISOString().slice(0, 10) === other && row.slot === "PM"
      )
    ).toBe(false);
  });

  it("removes a stored past mark without validating it as a new availability date", async () => {
    const X = await fixture(["BASIC"]);
    const pastDate = "2026-12-10";
    await prisma.phaseAvailability.create({
      data: {
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        phase: "BASIC",
        revision: 1,
        date: dbDate(pastDate),
        slot: "AM",
      },
    });
    await expect(
      setAvailabilityForMembership({
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        changes: [{ date: pastDate, slot: "AM", op: "remove" }],
      })
    ).resolves.toMatchObject({ count: 1 });
    expect(
      await prisma.phaseAvailability.count({ where: { cohortId: X.cohortId, membershipId: X.membershipId } })
    ).toBe(0);
  });

  it("rejects terminal-phase-only adds atomically and leaves confirmed rows untouchable", async () => {
    const X = await fixture(["BASIC", "ADVANCED"]);
    const [terminalOnlyDay, eligibleDay] = futureWorkingDays(2);
    await setOfferedDatesHandler({
      ctx: { user: { id: X.user.id } } as never,
      input: { cohortId: X.cohortId, phase: "BASIC", dates: [terminalOnlyDay] },
    } as never);
    await setOfferedDatesHandler({
      ctx: { user: { id: X.user.id } } as never,
      input: { cohortId: X.cohortId, phase: "ADVANCED", dates: [eligibleDay] },
    } as never);
    await prisma.phaseAvailability.create({
      data: {
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        phase: "BASIC",
        revision: 1,
        date: dbDate(terminalOnlyDay),
        slot: "AM",
      },
    });
    await prisma.phaseSchedulingRound.update({
      where: { cohortId_phase: { cohortId: X.cohortId, phase: "BASIC" } },
      data: { state: "CONFIRMED" },
    });
    await expect(
      setAvailabilityForMembership({
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        changes: [
          { date: terminalOnlyDay, slot: "PM", op: "add" },
          { date: eligibleDay, slot: "AM", op: "add" },
        ],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await rows(X.cohortId, X.membershipId)).map((row) => [row.phase, row.slot])).toEqual([
      ["BASIC", "AM"],
    ]);
    await expect(
      setAvailabilityForMembership({
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        changes: [{ date: terminalOnlyDay, slot: "AM", op: "remove" }],
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("read-only") });
    expect(
      await prisma.phaseAvailability.count({
        where: { cohortId: X.cohortId, membershipId: X.membershipId, phase: "BASIC" },
      })
    ).toBe(1);
  });

  it("accepts COMMON_FOUND changes and resets the stored state to COLLECTING", async () => {
    const X = await fixture(["BASIC"]);
    const [day] = futureWorkingDays(1);
    await setOfferedDatesHandler({
      ctx: { user: { id: X.user.id } } as never,
      input: { cohortId: X.cohortId, phase: "BASIC", dates: [day] },
    } as never);
    await prisma.phaseSchedulingRound.update({
      where: { cohortId_phase: { cohortId: X.cohortId, phase: "BASIC" } },
      data: { state: "COMMON_FOUND" },
    });
    await setAvailabilityForMembership({
      cohortId: X.cohortId,
      membershipId: X.membershipId,
      changes: [{ date: day, slot: "AM", op: "add" }],
    });
    expect(
      (
        await prisma.phaseSchedulingRound.findUniqueOrThrow({
          where: { cohortId_phase: { cohortId: X.cohortId, phase: "BASIC" } },
        })
      ).state
    ).toBe("COLLECTING");
    expect(
      await prisma.phaseAvailability.count({
        where: { cohortId: X.cohortId, membershipId: X.membershipId, phase: "BASIC", revision: 1 },
      })
    ).toBe(1);
  });

  it("rejects terminal writes through both entry points", async () => {
    const X = await fixture(["BASIC"]);
    const [day] = futureWorkingDays(1);
    await setOfferedDatesHandler({
      ctx: { user: { id: X.user.id } } as never,
      input: { cohortId: X.cohortId, phase: "BASIC", dates: [day] },
    } as never);
    await prisma.phaseSchedulingRound.update({
      where: { cohortId_phase: { cohortId: X.cohortId, phase: "BASIC" } },
      data: { state: "CANCELLED" },
    });
    await expect(
      participantSetAvailabilityHandler({
        input: { token: X.token, changes: [{ date: day, slot: "AM", op: "add" }] } as never,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      setAvailabilityForMembership({
        cohortId: X.cohortId,
        membershipId: X.membershipId,
        changes: [{ date: day, slot: "AM", op: "remove" }],
      })
    ).resolves.toMatchObject({ count: 0 });
  });
});
