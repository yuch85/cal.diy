// Lane C real-DB proof. Real handlers (COURSE_SRC), real Postgres, real generated prisma client.
import { prisma } from "./stubs/prisma";
const SRC = process.env.COURSE_SRC ?? "/tmp/caldiy-review";
const { proposeScheduleHandler, confirmScheduleHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/rounds/schedule.handler`);
const { setAssignmentStatusHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/lessons/setAssignmentStatus.handler`);
const { requestRescheduleHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/rounds/requestReschedule.handler`);
const { setOfferedDatesHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/cohorts/setOfferedDates.handler`);
const { proposeTimeHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/rounds/proposals.handler`);

const C = "/tmp/caldiy-review/packages/trpc/server/routers/viewer/course";
const ctx = { user: { id: 0 } } as any;
let failures = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"} | ${name}${detail ? " | " + detail : ""}`);
};

function weekdays(n: number, skip = 0): string[] {
  const out: string[] = [];
  const d = new Date(Date.now() + 86400000); // start tomorrow (SGT server clock)
  for (let i = 0; out.length < n + skip; i++) {
    const t = new Date(d.getTime() + i * 86400000);
    const dow = t.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push(t.toISOString().slice(0, 10));
  }
  return out.slice(skip);
}
const dbDate = (s: string) => new Date(`${s}T00:00:00Z`);

async function mark(mids: number[], revision: number, dates: string[]) {
  await prisma.phaseAvailability.createMany({
    data: mids.flatMap((mid) => dates.map((d) => ({ cohortId: COHORT, phase: "BASIC" as const, membershipId: mid, revision, date: dbDate(d), slot: "AM" as const }))),
  });
}
let COHORT = 0;

async function main() {
  // clean slate
  await prisma.lessonRequiredAttendee.deleteMany({}); await prisma.lessonAssignment.deleteMany({});
  await prisma.phaseTimeProposalResponse.deleteMany({}); await prisma.phaseTimeProposal.deleteMany({});
  await prisma.phaseAvailability.deleteMany({}); await prisma.phaseSchedulingRound.deleteMany({});
  await prisma.phaseOfferedDate.deleteMany({}); await prisma.coursePhaseOpening.deleteMany({});
  await prisma.courseLesson.deleteMany({}); await prisma.courseParticipantLink.deleteMany({});
  await prisma.courseMembership.deleteMany({}); await prisma.courseCohort.deleteMany({});
  await prisma.user.deleteMany({ where: { email: { endsWith: "@proof.local" } } });

  const u = await prisma.user.create({ data: { email: "instructor@proof.local", username: `proof-${Date.now()}` } });
  ctx.user.id = u.id;
  const cohort = await prisma.courseCohort.create({ data: { name: "Proof Cohort" } });
  COHORT = cohort.id;
  await prisma.coursePhaseOpening.create({ data: { cohortId: COHORT, phase: "BASIC", openedById: u.id } });
  const m1 = await prisma.courseMembership.create({ data: { cohortId: COHORT, userId: u.id, displayName: "Instr", role: "INSTRUCTOR" } });
  const m2 = await prisma.courseMembership.create({ data: { cohortId: COHORT, displayName: "Stu A", email: "a@proof.local", role: "STUDENT" } });
  const m3 = await prisma.courseMembership.create({ data: { cohortId: COHORT, displayName: "Stu B", email: "b@proof.local", role: "STUDENT" } });
  const mids = [m1.id, m2.id, m3.id];
  for (let i = 1; i <= 3; i++) {
    await prisma.courseLesson.create({ data: { cohortId: COHORT, phase: "BASIC", position: i, title: `L${i}`, length: 90, instructorId: u.id } });
  }
  const ds = weekdays(4);

  // A: propose -> confirm -> confirm-again -> concurrent confirms
  let round = await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } });
  await mark(mids, 1, ds);
  const p1 = await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  ok("A1 propose returns 3 chronological separate-day assignments", p1.proposal.length === 3 && new Set(p1.proposal.map((a) => a.date)).size === 3 && p1.proposal[0].date === ds[0], JSON.stringify(p1.proposal.map((a) => a.date)));
  const c1 = await confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p1.proposalHash } });
  const rows = await prisma.lessonAssignment.findMany({ where: { lesson: { cohortId: COHORT } }, orderBy: { date: "asc" } });
  ok("A2 confirm writes 3 assignments, round CONFIRMED", rows.length === 3 && c1.state === "CONFIRMED");
  let again: any = null;
  try { await confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p1.proposalHash } }); } catch (e: any) { again = e; }
  ok("A3 confirm-after-confirm rejected CONFLICT", again?.code === "CONFLICT", again?.code);

  // B: concurrent confirms after reschedule -> exactly one wins
  await requestRescheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  round = await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } });
  ok("B0 reschedule bumped to revision 2 COLLECTING", round!.revision === 2 && round!.state === "COLLECTING");
  await mark(mids, 2, ds);
  const p2 = await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  const results = await Promise.allSettled([
    confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p2.proposalHash } }),
    confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p2.proposalHash } }),
  ]);
  const wins = results.filter((r) => r.status === "fulfilled").length;
  const rej = results.find((r) => r.status === "rejected") as any;
  const rejCode = rej?.reason?.code ?? rej?.reason?.constructor?.name;
  const rejMsg = (rej?.reason?.message ?? "").split("\n")[0].slice(0, 120);
  ok("B1 concurrent confirms: exactly 1 win, 1 rejection on real DB", wins === 1 && !!rej, `rejection code=${rejCode} msg=${rejMsg}`);

  // C: offered-set gap reproduction (pin c0d5664 behavior)
  await requestRescheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  round = await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } });
  await mark(mids, round!.revision, ds);
  await setOfferedDatesHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", dates: ds.slice(1) } }); // excludes ds[0]
  const p3 = await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  const FIXED = process.env.EXPECT_FIXED === "true";
  const usesExcluded = p3.proposal.some((a) => a.date === ds[0]);
  if (FIXED) ok("C1 solver does not schedule on offered-excluded date (marks predate the set)", !usesExcluded, usesExcluded ? `still schedules ${ds[0]}` : ds[0]);
  else console.log(`${usesExcluded ? "BUG-REPRODUCED" : "BOUNDED"} | C1 solver ${usesExcluded ? "still schedules" : "does not schedule"} on offered-excluded date ${ds[0]} (marks predate the set)`);
  let pt: any = null;
  try { pt = await proposeTimeHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", date: ds[0], startTime: "13:00", endTime: "14:30" } }); } catch (e: any) { pt = e; }
  if (FIXED) ok("C2 proposeTime on non-offered date rejected", !(pt && !pt.code), pt?.code ?? `accepted (proposal id ${pt?.id})`);
  else console.log(`${pt && !pt.code ? "GAP" : "GATED"} | C2 proposeTime on non-offered date: ${pt?.code ?? "accepted (proposal id " + pt?.id + ")"}`);

  // D: held survives re-flow; future CANCELLED does not pin floor (real DB)
  const cD = await confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p3.proposalHash } }).catch((e) => e);
  const offeredSet = new Set(ds.slice(1));
  const outside = p3.proposal.filter((a: any) => !offeredSet.has(a.date)).map((a: any) => a.date);
  const d0code = (cD as any)?.code;
  ok("D0 confirm after offered change lands inside offered set", !d0code && outside.length === 0, `${d0code ?? "CONFIRMED"}; outside: ${outside.length ? outside.join(",") : "none"}`);
  const l1 = await prisma.courseLesson.findFirst({ where: { cohortId: COHORT, position: 1 } });
  await setAssignmentStatusHandler({ ctx, input: { lessonId: l1!.id, status: "HELD" } });
  const heldRow = await prisma.lessonAssignment.findUnique({ where: { lessonId: l1!.id } });
  await requestRescheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  round = await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } });
  const ds2 = weekdays(6, 2);
  await mark(mids, round!.revision, ds2);
  await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  const heldAfter = await prisma.lessonAssignment.findUnique({ where: { lessonId: l1!.id } });
  ok("D1 HELD row survives re-flow untouched on real DB", heldAfter!.date.getTime() === heldRow!.date.getTime() && heldAfter!.status === "HELD");
  const l2 = await prisma.courseLesson.findFirst({ where: { cohortId: COHORT, position: 2 }, include: { assignment: true } });
  const l2date = l2!.assignment!.date.toISOString().slice(0, 10);
  await setAssignmentStatusHandler({ ctx, input: { lessonId: l2!.id, status: "CANCELLED" } });
  const p4 = await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  const l3slot = p4.proposal.find((a: any) => a.lessonId !== l1!.id);
  ok("D2 future CANCELLED does not pin floor (L3 not pushed past ghost date)", !!l3slot && l3slot.date <= ds2[1], `cancelled=${l2date} remaining->${l3slot?.date}`);

  const tables = await prisma.$queryRawUnsafe<any[]>("SELECT count(*)::int AS n FROM \"PhaseOfferedDate\"");
  console.log(`INFO | PhaseOfferedDate rows: ${tables[0].n}`);
  console.log(`RESULT proof.ts: ${failures} failure(s)`);
  if (failures > 0) process.exitCode = 1;
  await prisma.$disconnect();
}
main().catch((e) => { console.error("PROOF-ERROR", e); process.exit(1); });
