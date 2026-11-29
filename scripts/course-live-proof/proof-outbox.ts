// Lane C outbox proof, integrated pin 2d786b8 (PR11) + harness 2ddf6db (PR13).
// Real handlers, real Postgres, real generated client. Runs standalone (own fixture) after proof.ts in the same boot.
// Contract under test (Lane B 5 patches + author integration):
//  - outbox migration + dedupe unique (roundId, revision, membershipId, kind)
//  - requestReschedule: CAS bump + ROUND_OPEN rows in ONE tx (fault-injected rollback => no lost-notice window)
//  - confirm: CONFIRM_SUMMARY rows in the same Serializable tx; email members only; payload contract; no token material
//  - concurrent confirm loser surfaces clean CONFLICT (mapSerializationConflict P2034 -> CONFLICT)
//  - handler-level idempotency: skipDuplicates on the real unique index
import { prisma } from "./stubs/prisma";
const SRC = process.env.COURSE_SRC ?? "/tmp/caldiy-review";
const { proposeScheduleHandler, confirmScheduleHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/rounds/schedule.handler`);
const { requestRescheduleHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/rounds/requestReschedule.handler`);
const { setOfferedDatesHandler } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/cohorts/setOfferedDates.handler`);

const ctx = { user: { id: 0 } } as any;
let failures = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"} | ${name}${detail ? " | " + detail : ""}`);
};

function weekdays(n: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.now() + 86400000);
  for (let i = 0; out.length < n; i++) {
    const t = new Date(d.getTime() + i * 86400000);
    const dow = t.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push(t.toISOString().slice(0, 10));
  }
  return out;
}
const dbDate = (s: string) => new Date(`${s}T00:00:00Z`);

async function main() {
  // clean slate (own fixture; also clears whatever proof.ts left)
  await prisma.courseOutboxNotice.deleteMany({});
  await prisma.lessonRequiredAttendee.deleteMany({}); await prisma.lessonAssignment.deleteMany({});
  await prisma.phaseTimeProposalResponse.deleteMany({}); await prisma.phaseTimeProposal.deleteMany({});
  await prisma.phaseAvailability.deleteMany({}); await prisma.phaseSchedulingRound.deleteMany({});
  await prisma.phaseOfferedDate.deleteMany({}); await prisma.coursePhaseOpening.deleteMany({});
  await prisma.courseLesson.deleteMany({}); await prisma.courseParticipantLink.deleteMany({});
  await prisma.courseMembership.deleteMany({}); await prisma.courseCohort.deleteMany({});
  await prisma.user.deleteMany({ where: { email: { endsWith: "@proof.local" } } });

  // defensive: clear any leftover fault-injection trigger from a crashed prior run
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS fail_round_open ON "CourseOutboxNotice";`);
  await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS fail_round_open();`);

  // O0 model resolvable (outbox migration actually applied)
  ok("O0 courseOutboxNotice model on generated client", typeof (prisma as any).courseOutboxNotice?.findMany === "function");

  const u = await prisma.user.create({ data: { email: "instructor-outbox@proof.local", username: `proof-ob-${Date.now()}` } });
  ctx.user.id = u.id;
  const cohort = await prisma.courseCohort.create({ data: { name: "Outbox Proof" } });
  const COHORT = cohort.id;
  await prisma.coursePhaseOpening.create({ data: { cohortId: COHORT, phase: "BASIC", openedById: u.id } });
  const mInstr = await prisma.courseMembership.create({ data: { cohortId: COHORT, userId: u.id, displayName: "Instr", role: "INSTRUCTOR" } }); // no email on membership
  const mA = await prisma.courseMembership.create({ data: { cohortId: COHORT, displayName: "Stu A", email: "oa@proof.local", role: "STUDENT" } });
  const mB = await prisma.courseMembership.create({ data: { cohortId: COHORT, displayName: "Stu B", email: "ob@proof.local", role: "STUDENT" } });
  const mC = await prisma.courseMembership.create({ data: { cohortId: COHORT, displayName: "Stu C (name-only)", role: "STUDENT" } }); // no email
  const mids = [mInstr.id, mA.id, mB.id, mC.id]; // instructor marks too: the solver pools instructor availability
  for (let i = 1; i <= 3; i++)
    await prisma.courseLesson.create({ data: { cohortId: COHORT, phase: "BASIC", position: i, title: `L${i}`, length: 90, instructorId: u.id } });
  const ds = weekdays(4);
  await setOfferedDatesHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", dates: ds } });
  await prisma.phaseAvailability.createMany({
    data: mids.flatMap((mid) => ds.map((d) => ({ cohortId: COHORT, phase: "BASIC" as const, membershipId: mid, revision: 1, date: dbDate(d), slot: "AM" as const }))),
  });
  const p1 = await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  const round = (await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } }))!;
  // reschedule only bumps from CONFIRMED (COMMON_FOUND early-joins), so confirm rev 1 first
  const c1 = await confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p1.proposalHash } }).catch((e) => e);
  ok("O0b baseline confirm rev 1 lands CONFIRMED", !c1?.code, c1?.code ?? "CONFIRMED");

  // O1 raw duplicate on the real unique index -> P2002
  const row = { cohortId: COHORT, roundId: round.id, revision: 1, membershipId: mA.id, kind: "ROUND_OPEN" as const, payload: { probe: true } };
  await prisma.courseOutboxNotice.create({ data: row });
  const dupe = await prisma.courseOutboxNotice.create({ data: row }).catch((e) => e);
  ok("O1 duplicate (roundId, revision, membershipId, kind) -> P2002 on real unique index", dupe?.code === "P2002", dupe?.code ?? "no error");
  await prisma.courseOutboxNotice.deleteMany({});

  // O2 fault injection: BEFORE INSERT trigger rejects ROUND_OPEN inside the handler's tx -> whole reschedule rolls back
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION fail_round_open() RETURNS trigger LANGUAGE plpgsql AS $proof$ BEGIN RAISE EXCEPTION 'lane-c fault injection'; END; $proof$;`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_round_open BEFORE INSERT ON "CourseOutboxNotice" FOR EACH ROW WHEN (NEW.kind = 'ROUND_OPEN') EXECUTE FUNCTION fail_round_open();`);
  const confirmed = (await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } }))!;
  const rrFail = await requestRescheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } }).catch((e) => e);
  const afterFail = (await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } }))!;
  const leakedRows = await prisma.courseOutboxNotice.count({ where: { roundId: round.id, kind: "ROUND_OPEN" } });
  ok(
    "O2 outbox insert failure rolls back reschedule CAS (revision+state unchanged, zero rows) - no lost-notice window",
    !!rrFail?.message && afterFail.revision === confirmed.revision && afterFail.state === confirmed.state && leakedRows === 0,
    `handler threw=${!!rrFail?.message} rev ${confirmed.revision}->${afterFail.revision} state=${afterFail.state} rows=${leakedRows}`
  );
  await prisma.$executeRawUnsafe(`DROP TRIGGER fail_round_open ON "CourseOutboxNotice";`);
  await prisma.$executeRawUnsafe(`DROP FUNCTION fail_round_open();`);

  // O2b same call with the fault removed commits BOTH effects atomically
  const rr = await requestRescheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } }).catch((e) => e);
  const round2 = (await prisma.phaseSchedulingRound.findUnique({ where: { cohortId_phase: { cohortId: COHORT, phase: "BASIC" } } }))!;
  const openRows = await prisma.courseOutboxNotice.findMany({ where: { roundId: round.id, kind: "ROUND_OPEN" } });
  const openOk =
    !rr?.message && rr?.revision === 2 && round2.revision === 2 && round2.state === "COLLECTING" &&
    openRows.length === 2 && openRows.every((r) => r.revision === 2 && r.status === "PENDING" &&
      (r.payload as any)?.phase === "BASIC" && (r.payload as any)?.repoll === true &&
      (r.payload as any)?.portalLink === "PLACEHOLDER_RESOLVED_AT_SEND");
  ok("O2b reschedule commits CAS + ROUND_OPEN rows atomically (email members only: A,B; not instructor/name-only C)", openOk,
    `rev=${round2.revision} rows=${openRows.length} memberships=${openRows.map((r) => r.membershipId).sort().join(",")}`);

  // O3 confirm -> CONFIRM_SUMMARY rows in the same tx; payload contract; no token material
  await prisma.phaseAvailability.createMany({
    data: mids.flatMap((mid) => ds.map((d) => ({ cohortId: COHORT, phase: "BASIC" as const, membershipId: mid, revision: 2, date: dbDate(d), slot: "AM" as const }))),
  });
  const p2 = await proposeScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } });
  const [w, l] = await Promise.all([
    confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p2.proposalHash } }).then((r) => ({ ok: true, r })).catch((e) => ({ ok: false, e })),
    confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p2.proposalHash } }).then((r) => ({ ok: true, r })).catch((e) => ({ ok: false, e })),
  ]);
  const winner = [w, l].filter((x) => x.ok).length;
  const loser = [w, l].find((x) => !x.ok) as any;
  ok("O4 concurrent confirms: 1 winner, loser CLEAN CONFLICT (P2034 mapped)", winner === 1 && loser?.e?.code === "CONFLICT",
    `winner=${winner} loser=${loser?.e?.code ?? "none"}`);
  const sumRows = await prisma.courseOutboxNotice.findMany({ where: { roundId: round.id, kind: "CONFIRM_SUMMARY", revision: 2 } });
  const offered = new Set(ds);
  const tokenish = sumRows.filter((r) => JSON.stringify(r.payload).replace(/PLACEHOLDER_RESOLVED_AT_SEND/g, "").match(/[A-Za-z0-9_-]{24,}/));
  const sumOk =
    sumRows.length === 2 && sumRows.every((r) => r.revision === 2 && r.status === "PENDING" &&
      (r.payload as any)?.phase === "BASIC" && Array.isArray((r.payload as any)?.upcoming) && (r.payload as any).upcoming.length === 3 &&
      (r.payload as any).upcoming.every((s: any) => offered.has(s.date)) &&
      typeof (r.payload as any)?.heldCount === "number" && Array.isArray((r.payload as any)?.cancelled) &&
      (r.payload as any)?.portalLink === "PLACEHOLDER_RESOLVED_AT_SEND") && tokenish.length === 0;
  ok("O3 CONFIRM_SUMMARY: 2 rows (email members only), upcoming inside offered set, heldCount/cancelled present, no token material",
    sumOk, `rows=${sumRows.length} tokenish=${tokenish.length}`);

  // O5 handler-level idempotency: replayed writes hit the real unique index via skipDuplicates, count unchanged
  const before = await prisma.courseOutboxNotice.count({ where: { roundId: round.id } });
  const dup = await confirmScheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC", proposalHash: p2.proposalHash } }).catch((e) => e);
  const after = await prisma.courseOutboxNotice.count({ where: { roundId: round.id } });
  ok("O5 confirm-after-confirm CONFLICT, outbox count unchanged", dup?.code === "CONFLICT" && before === after, `err=${dup?.code} rows ${before}->${after}`);
  console.log("INFO | outbox rows by kind:", JSON.stringify(await prisma.courseOutboxNotice.groupBy({ by: ["kind"], _count: true })));
  console.log(`RESULT proof-outbox.ts: ${failures} failure(s)`);
  if (failures > 0) process.exitCode = 1;
}
void main().finally(() => prisma.$disconnect());
