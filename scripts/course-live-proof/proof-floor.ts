// Lane C targeted floor proof (PR14 9d7de1c): with NO defined offered set, the pool floor must
// keep stale/past/weekend marks and accepted weekend proposals (pre-gate rows, inserted directly)
// out of the assigned schedule. Pre-floor code leaks future weekend dates into the schedule
// (search minOrder only excluded past instants), so scenario A is the discriminating control.
// Run with COURSE_SRC at the code under test; exits nonzero on failure.
import { prisma } from "./stubs/prisma";
const SRC = process.env.COURSE_SRC ?? "/tmp/caldiy-review";
const { proposeScheduleHandler, confirmScheduleHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/rounds/schedule.handler`);
const ctx = { user: { id: 0 } } as any;
let failures = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"} | ${name}${detail ? " | " + detail : ""}`);
};
const dbDate = (s: string) => new Date(`${s}T00:00:00Z`);
const PAST = "2026-11-25"; // Wednesday, clearly past vs cohort today (2026-11-29)
const SAT = "2026-12-05";  // future Saturday
const SUN = "2026-12-06";  // future Sunday
const OK1 = "2026-11-30";  // Monday
const OK2 = "2026-12-01";  // Tuesday
const banned = new Set([PAST, SAT, SUN]);

async function makeCohort(name: string, email: string, markDates: string[], lessons: number) {
  const u = await prisma.user.create({ data: { email, username: `proof-fl-${Date.now()}-${name}` } });
  const cohort = await prisma.courseCohort.create({ data: { name } });
  await prisma.coursePhaseOpening.create({ data: { cohortId: cohort.id, phase: "BASIC", openedById: u.id } });
  const mI = await prisma.courseMembership.create({ data: { cohortId: cohort.id, userId: u.id, displayName: "Instr", role: "INSTRUCTOR" } });
  const mA = await prisma.courseMembership.create({ data: { cohortId: cohort.id, displayName: "Stu A", email: `${name}a@proof.local`, role: "STUDENT" } });
  const mB = await prisma.courseMembership.create({ data: { cohortId: cohort.id, displayName: "Stu B", email: `${name}b@proof.local`, role: "STUDENT" } });
  for (let i = 1; i <= lessons; i++)
    await prisma.courseLesson.create({ data: { cohortId: cohort.id, phase: "BASIC", position: i, title: `L${i}`, length: 90, instructorId: u.id } });
  await prisma.phaseAvailability.createMany({
    data: [mI.id, mA.id, mB.id].flatMap((mid) =>
      markDates.map((d) => ({ cohortId: cohort.id, phase: "BASIC" as const, membershipId: mid, revision: 1, date: dbDate(d), slot: "AM" as const }))),
  });
  await prisma.phaseTimeProposal.create({
    data: { cohortId: cohort.id, phase: "BASIC", membershipId: mA.id, revision: 1, date: dbDate(SUN),
      startTime: new Date("1970-01-01T13:00:00Z"), endTime: new Date("1970-01-01T14:30:00Z"), state: "ACCEPTED" },
  });
  return { cohort, u };
}

async function main() {
  await prisma.courseOutboxNotice.deleteMany({});
  await prisma.lessonRequiredAttendee.deleteMany({}); await prisma.lessonAssignment.deleteMany({});
  await prisma.phaseTimeProposalResponse.deleteMany({}); await prisma.phaseTimeProposal.deleteMany({});
  await prisma.phaseAvailability.deleteMany({}); await prisma.phaseSchedulingRound.deleteMany({});
  await prisma.phaseOfferedDate.deleteMany({}); await prisma.coursePhaseOpening.deleteMany({});
  await prisma.courseLesson.deleteMany({}); await prisma.courseParticipantLink.deleteMany({});
  await prisma.courseMembership.deleteMany({}); await prisma.courseCohort.deleteMany({});
  await prisma.user.deleteMany({ where: { email: { endsWith: "@proof.local" } } });

  // Scenario A (discriminating): only ONE valid future weekday for 2 lessons; the rest are
  // past/weekend rows + an accepted Sunday proposal. Floored pool has 1 date -> must refuse.
  const A = await makeCohort("FloorA", "instructor-floora@proof.local", [PAST, SAT, OK1], 2);
  ctx.user.id = A.u.id;
  const pA = await proposeScheduleHandler({ ctx, input: { cohortId: A.cohort.id, phase: "BASIC" } }).catch((e) => e);
  const aLeaked = !pA?.code ? pA.proposal.map((x: any) => x.date).filter((d: string) => banned.has(d)) : [];
  ok("F1 scarcity: past/weekend/proposal dates cannot complete the schedule (BAD_REQUEST, no leak)",
    pA?.code === "BAD_REQUEST", pA?.code ?? `proposed ${JSON.stringify(pA.proposal.map((x: any) => x.date))} leaked=${JSON.stringify(aLeaked)}`);

  // Scenario B (preference guard): enough valid weekdays; solver must pick only those.
  const B = await makeCohort("FloorB", "instructor-floorb@proof.local", [PAST, SAT, SUN, OK1, OK2], 2);
  ctx.user.id = B.u.id;
  const pB = await proposeScheduleHandler({ ctx, input: { cohortId: B.cohort.id, phase: "BASIC" } }).catch((e) => e);
  ok("F2 plenty: propose succeeds with 2 assignments", !pB?.code && pB?.proposal?.length === 2, pB?.code ?? `${pB?.proposal?.length} assignments`);
  if (!pB?.code) {
    const dates = pB.proposal.map((a: any) => a.date);
    const leaked = dates.filter((d: string) => banned.has(d));
    ok("F3 proposal contains only valid future weekdays", leaked.length === 0 && dates.every((d: string) => d === OK1 || d === OK2),
      `dates=${JSON.stringify(dates)} leaked=${JSON.stringify(leaked)}`);
    const c = await confirmScheduleHandler({ ctx, input: { cohortId: B.cohort.id, phase: "BASIC", proposalHash: pB.proposalHash } }).catch((e) => e);
    const asg = await prisma.lessonAssignment.findMany({ where: { lesson: { cohortId: B.cohort.id } }, select: { date: true } });
    const assigned = asg.map((a) => a.date.toISOString().slice(0, 10));
    const leakedA = assigned.filter((d) => banned.has(d));
    ok("F4 confirmed schedule contains only valid future weekdays", !c?.code && leakedA.length === 0, `assigned=${JSON.stringify(assigned)} leaked=${JSON.stringify(leakedA)}`);
  }
  console.log(`RESULT proof-floor.ts: ${failures} failure(s)`);
  if (failures > 0) process.exitCode = 1;
}
void main().finally(() => prisma.$disconnect());
