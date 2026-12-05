// @vitest-environment node
// Real DB, real handlers (propose -> confirm -> outbox rows) for the
// whole-course state in the confirm notice. Ported from lane C's live
// proof (8/8, incl. concurrent confirms). Skipped unless COURSE_REAL_DB=1
// and DATABASE_URL points at a migrated scratch database. Cleanup is
// scoped to this run's tag; nothing global is deleted.
import { afterAll, describe, expect, it } from "vitest";

import prisma from "@calcom/prisma";

import { setOfferedDatesHandler } from "../cohorts/setOfferedDates.handler";
import { isWorkingDay } from "../lib/sgHolidays";
import { requestRescheduleHandler } from "./requestReschedule.handler";
import { confirmScheduleHandler, proposeScheduleHandler } from "./schedule.handler";

const run = process.env.COURSE_REAL_DB === "1";
const tag = `fin${Date.now()}`;
const cohortIds: number[] = [];
type Phase = "BASIC" | "ADVANCED";
const dbDate = (s: string) => new Date(`${s}T00:00:00Z`);

function days(n: number, skip = 0): string[] {
  const out: string[] = [];
  for (let i = 1; out.length < n + skip; i++) {
    const s = new Date(Date.now() + i * 86400000).toISOString().slice(0, 10);
    if (isWorkingDay(s)) out.push(s);
  }
  return out.slice(skip);
}

async function mkCohort(name: string, phases: Phase[], per = 2) {
  const u = await prisma.user.create({ data: { email: `${tag}-${name}@example.test`, username: `${tag}${name}` } });
  const ctx = { user: { id: u.id } } as never;
  const c = await prisma.courseCohort.create({ data: { name: `${tag} ${name}` } });
  cohortIds.push(c.id);
  const mem = (displayName: string, role: "INSTRUCTOR" | "STUDENT", extra: object) =>
    prisma.courseMembership.create({ data: { cohortId: c.id, displayName, role, ...extra } });
  const inst = await mem("I", "INSTRUCTOR", { userId: u.id });
  const A = await mem("A", "STUDENT", { email: `a-${tag}-${name}@example.test` });
  const B = await mem("B", "STUDENT", { email: `b-${tag}-${name}@example.test` });
  const N = await mem("N", "STUDENT", {}); // no email: never gets a row
  const mids = [inst.id, A.id, B.id, N.id];
  for (const [pi, ph] of phases.entries()) {
    await prisma.coursePhaseOpening.create({ data: { cohortId: c.id, phase: ph, openedById: u.id } });
    for (let i = 1; i <= per; i++)
      await prisma.courseLesson.create({
        data: { cohortId: c.id, phase: ph, position: i, title: `${ph}${i}`, length: 90, instructorId: u.id },
      });
    const ds = days(per + 1, pi * (per + 2));
    await setOfferedDatesHandler({ ctx, input: { cohortId: c.id, phase: ph, dates: ds } } as never);
    await prisma.phaseAvailability.createMany({
      data: mids.flatMap((m) => ds.map((d) => ({ cohortId: c.id, phase: ph, membershipId: m, revision: 1, date: dbDate(d), slot: "AM" as const }))),
    });
  }
  return { ctx, c, mids };
}
type Cohort = Awaited<ReturnType<typeof mkCohort>>;

const rows = (cohortId: number) =>
  prisma.courseOutboxNotice.findMany({ where: { cohortId, kind: "CONFIRM_SUMMARY" }, orderBy: { id: "asc" } });
const scope = (r: { payload: unknown }) => (r.payload as { scope?: string })?.scope ?? null;
const propose = (X: Cohort, phase: Phase) =>
  proposeScheduleHandler({ ctx: X.ctx, input: { cohortId: X.c.id, phase } } as never);
const confirm = async (X: Cohort, phase: Phase) => {
  const p = await propose(X, phase);
  return confirmScheduleHandler({ ctx: X.ctx, input: { cohortId: X.c.id, phase, proposalHash: p.proposalHash } } as never);
};

describe.skipIf(!run)("confirm notice: whole-course state (real DB, real handlers)", () => {
  afterAll(async () => {
    await prisma.courseCohort.deleteMany({ where: { id: { in: cohortIds } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } });
    await prisma.$disconnect();
  }, 60_000);

  it("BASIC confirm with ADVANCED lessons unscheduled stays a phase summary; the last confirm carries the whole course in ONE row per emailed recipient", async () => {
    const X = await mkCohort("x", ["BASIC", "ADVANCED"]);
    await confirm(X, "BASIC");
    const r1 = await rows(X.c.id);
    expect(r1).toHaveLength(2);
    expect(r1.every((r) => scope(r) === null)).toBe(true);
    await confirm(X, "ADVANCED");
    const all = await rows(X.c.id);
    expect(all).toHaveLength(4); // no extra final row next to the phase summary
    const last = all.slice(2);
    expect(last.every((r) => scope(r) === "COURSE_FINAL")).toBe(true);
    const pay = last[0].payload as { course: { BASIC: { upcoming: unknown[] }; ADVANCED: { upcoming: unknown[] } }; portalLink: string };
    expect(pay.course.BASIC.upcoming).toHaveLength(2);
    expect(pay.course.ADVANCED.upcoming).toHaveLength(2);
    expect(pay.portalLink).toBe("PLACEHOLDER_RESOLVED_AT_SEND");
    expect(JSON.stringify(pay)).not.toMatch(/tokenHash/i);

    // Reschedule after final: the new revision may carry COURSE_FINAL again.
    await requestRescheduleHandler({ ctx: X.ctx, input: { cohortId: X.c.id, phase: "BASIC" } } as never);
    const rd = await prisma.phaseSchedulingRound.findUniqueOrThrow({ where: { cohortId_phase: { cohortId: X.c.id, phase: "BASIC" } } });
    const od = await prisma.phaseOfferedDate.findMany({ where: { cohortId: X.c.id, phase: "BASIC" } });
    await prisma.phaseAvailability.createMany({
      data: X.mids.flatMap((m) => od.map((o) => ({ cohortId: X.c.id, phase: "BASIC" as const, membershipId: m, revision: rd.revision, date: o.date, slot: "AM" as const }))),
      skipDuplicates: true,
    });
    await confirm(X, "BASIC");
    const rev2 = (await rows(X.c.id)).filter((r) => r.revision === rd.revision);
    expect(rev2).toHaveLength(2);
    expect(rev2.every((r) => scope(r) === "COURSE_FINAL")).toBe(true);
  });

  it("a cohort whose ADVANCED lessons are not created yet is never final, and another fully fixed cohort does not leak", async () => {
    const Y = await mkCohort("y", ["BASIC"]);
    await confirm(Y, "BASIC");
    const ys = await rows(Y.c.id);
    expect(ys).toHaveLength(2);
    expect(ys.every((r) => scope(r) === null)).toBe(true);
  });

  it("both phases confirmed concurrently (losers retried): the course never ends fully fixed without a COURSE_FINAL row", async () => {
    for (let i = 0; i < 4; i++) {
      const W = await mkCohort(`w${i}`, ["BASIC", "ADVANCED"]);
      const ph: Phase[] = ["BASIC", "ADVANCED"];
      const props = await Promise.all(ph.map((p) => propose(W, p)));
      const res = await Promise.all(
        ph.map((p, k) =>
          confirmScheduleHandler({ ctx: W.ctx, input: { cohortId: W.c.id, phase: p, proposalHash: props[k].proposalHash } } as never).catch((e) => e)
        )
      );
      for (const [k, r] of res.entries()) if ((r as { code?: string })?.code === "CONFLICT") await confirm(W, ph[k]);
      const finals = (await rows(W.c.id)).filter((r) => scope(r) === "COURSE_FINAL");
      const unscheduled = await prisma.courseLesson.count({ where: { cohortId: W.c.id, assignment: null } });
      expect(unscheduled).toBe(0);
      expect(finals.length).toBeGreaterThanOrEqual(2);
    }
  });
});
