// Lane C outbox proof (DRAFT pending Lane B integrated pin - finalize field names against the pin's actual Prisma model).
// Runs AFTER proof.ts in the same fresh DB (same env: COURSE_SRC, DATABASE_URL). Real handlers, real tx, real unique index.
// Contract under test (Lane B 5-patch set): outbox migration; dedupe unique (round revision, recipient, kind);
// requestReschedule CAS bump + ROUND_OPEN rows in ONE tx (rollback => no lost-notice window); confirm writes
// CONFIRM_SUMMARY rows (email members only; HELD count + upcoming; no raw tokens); confirm CAS loss writes nothing;
// P2034 from concurrent confirms mapped to clean CONFLICT.
import { prisma } from "./stubs/prisma";
const SRC = process.env.COURSE_SRC ?? "/tmp/caldiy-review";
const ok = (name: string, cond: boolean, detail = "") =>
  console.log(`${cond ? "PASS" : "FAIL"} | ${name}${detail ? " | " + detail : ""}`);

async function main() {
  // O0: discover the outbox model on the REAL generated client. Fail loudly listing candidates if absent.
  const modelKey = Object.keys(prisma as any).find((k) => /^[a-z]/.test(k) && /outbox/i.test(k));
  ok("O0 outbox model resolvable on generated client", !!modelKey, modelKey ?? "none found (outbox migration missing?)");
  if (!modelKey) return;
  const outbox = (prisma as any)[modelKey];

  // Fixture: reuse the same course/cohort/round builder as proof.ts (COPY THE FIXTURE BLOCK FROM proof.ts WHEN FINALIZING).
  // TODO(finalize-on-pin): real field names for the assertions below; placeholders marked <FIELD>.

  // O1 dedupe unique index on the real DB: second create with same (revision, recipient, kind) must P2002.
  // const dupe = await outbox.create({ data: <ROW_A> }).then(() => outbox.create({ data: <ROW_A> })).catch((e) => e);
  // ok("O1 duplicate (revision, recipient, kind) rejected by unique index", dupe?.code === "P2002", dupe?.code ?? "no error");

  // O2 tx atomicity via a REAL mid-tx failure: pre-seed a dedupe-colliding ROUND_OPEN row, then requestReschedule;
  // handler's outbox insert violates the unique index inside its tx => whole tx rolls back => revision unchanged, round still CONFIRMED.
  // const before = await prisma.courseSchedulingRound.findFirst({ where: { cohortId: COHORT, phase: "BASIC" } });
  // await outbox.create({ data: <ROUND_OPEN row matching the revision the handler will write> });
  // const rr = await requestRescheduleHandler({ ctx, input: { cohortId: COHORT, phase: "BASIC" } }).catch((e) => e);
  // const after = await prisma.courseSchedulingRound.findFirst({ where: { cohortId: COHORT, phase: "BASIC" } });
  // ok("O2 outbox failure rolls back the reschedule CAS (no lost-notice window)", after!.revision === before!.revision && after!.status === before!.status, `rev ${before!.revision}->${after!.revision} handler=${rr?.code ?? "ok"}`);

  // O3 confirm writes CONFIRM_SUMMARY rows: one per member WITH email, none for name-only; payload keys bounded, no token material.
  // const rows = await outbox.findMany({ where: { <kindField>: "CONFIRM_SUMMARY" } });
  // const leaked = rows.filter((r: any) => JSON.stringify(r).match(/[A-Za-z0-9_-]{32,}/)); // raw-token heuristic, tighten on pin
  // ok("O3 CONFIRM_SUMMARY rows: email members only, no token material", rows.length === <emailMemberCount> && leaked.length === 0, `${rows.length} rows`);

  // O4 concurrent confirms: exactly 1 winner AND loser now surfaces clean CONFLICT (Lane B P2034 mapping), outbox row count unchanged for loser.
  // const [w, l] = await Promise.all([confirmScheduleHandler(...), confirmScheduleHandler(...)].map(p => p.catch(e => e)));
  // ok("O4 loser gets clean CONFLICT (P2034 mapped) and writes no outbox rows", ...);
  console.log("INFO | proof-outbox scaffold executed - finalize TODO blocks against the integrated pin, then uncomment assertions");
}
void main().finally(() => prisma.$disconnect());
