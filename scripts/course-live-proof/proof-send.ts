// Lane C sender proof, corrected pin e98b878: safe crash/delivery semantics on a real DB.
// Injected recording mailer only - no external sends. Exits nonzero on failure.
import { prisma } from "./stubs/prisma";
const SRC = process.env.COURSE_SRC ?? "/tmp/caldiy-review";
const { dispatchPendingNotices, requeueStaleSending, requeueFailedNotices } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/lib/dispatchOutbox`);
const { generateParticipantToken } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/lib/tokens`);
let failures = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"} | ${name}${detail ? " | " + detail : ""}`);
};
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fixture(name: string) {
  const u = await prisma.user.create({ data: { email: `instr-${name}@proof.local`, username: `proof-s-${name}-${Date.now()}` } });
  const cohort = await prisma.courseCohort.create({ data: { name: `Send ${name}`, timezone: "Asia/Singapore" } });
  const mA = await prisma.courseMembership.create({ data: { cohortId: cohort.id, displayName: "Alice", email: `${name}a@proof.local`, role: "STUDENT" } });
  const mB = await prisma.courseMembership.create({ data: { cohortId: cohort.id, displayName: "Ben", email: `${name}b@proof.local`, role: "STUDENT" } });
  const mC = await prisma.courseMembership.create({ data: { cohortId: cohort.id, displayName: "NoEmail", role: "STUDENT" } });
  const round = await prisma.phaseSchedulingRound.create({ data: { cohortId: cohort.id, phase: "BASIC", state: "CONFIRMED", revision: 1 } });
  const mk = (membershipId: number, kind: "ROUND_OPEN" | "CONFIRM_SUMMARY") =>
    prisma.courseOutboxNotice.create({ data: { cohortId: cohort.id, roundId: round.id, revision: 1, membershipId, kind,
      payload: { phase: "BASIC", repoll: true, portalLink: "PLACEHOLDER_RESOLVED_AT_SEND" } } });
  return { cohort, round, mA, mB, mC, mk };
}

async function main() {
  for (const t of ["courseOutboxNotice", "courseParticipantLink", "phaseSchedulingRound", "courseMembership", "courseCohort"])
    await (prisma as any)[t].deleteMany({});
  await prisma.user.deleteMany({ where: { email: { endsWith: "@proof.local" } } });

  // S1 happy path
  const f1 = await fixture("s1");
  await f1.mk(f1.mA.id, "ROUND_OPEN"); await f1.mk(f1.mB.id, "ROUND_OPEN"); await f1.mk(f1.mC.id, "ROUND_OPEN");
  await f1.mk(f1.mA.id, "CONFIRM_SUMMARY"); await f1.mk(f1.mB.id, "CONFIRM_SUMMARY");
  const sentMsgs: { to: string; subject: string; text: string }[] = [];
  const r1 = await dispatchPendingNotices(prisma, { send: async (m: any) => { sentMsgs.push(m); } }, { webappUrl: "https://proof.local" });
  const rows1 = await prisma.courseOutboxNotice.findMany({ where: { cohortId: f1.cohort.id } });
  const links1 = await prisma.courseParticipantLink.findMany({ where: { membership: { cohortId: f1.cohort.id } } });
  const tokens1 = sentMsgs.map((m) => m.text.match(/\/course\/join\/([A-Za-z0-9_-]+)/)?.[1] ?? "");
  ok("S1 dispatch: 4 SENT (sentAt+linkId+claimedAt), 1 SKIPPED via CAS, counts exact",
    r1.sent === 4 && r1.skipped === 1 && r1.failed === 0 &&
    rows1.filter((r) => r.status === "SENT" && r.sentAt && r.participantLinkId && r.claimedAt).length === 4 &&
    rows1.filter((r) => r.status === "SKIPPED").length === 1, JSON.stringify(r1));
  ok("S1 token custody: raw token only in email body; DB stores non-matching hash",
    sentMsgs.length === 4 && tokens1.every((t) => t.length > 20) && links1.length === 4 &&
    links1.filter((l) => tokens1.includes(l.tokenHash)).length === 0 && links1.every((l) => l.revokedAt === null),
    `msgs=${sentMsgs.length} links=${links1.length}`);

  // S2 send failure: FAILED + link PRESERVED (flipped), other recipient unaffected
  const f2 = await fixture("s2");
  await f2.mk(f2.mA.id, "ROUND_OPEN"); await f2.mk(f2.mB.id, "ROUND_OPEN");
  const r2 = await dispatchPendingNotices(prisma, { send: async (m: any) => { if (m.to.includes("s2b@")) throw new Error("SMTP down"); } }, { webappUrl: "https://proof.local" });
  const rows2 = await prisma.courseOutboxNotice.findMany({ where: { cohortId: f2.cohort.id }, include: { membership: true } });
  const failedRow = rows2.find((r) => r.membership.id === f2.mB.id)!;
  const sentRow = rows2.find((r) => r.membership.id === f2.mA.id)!;
  const failedLink = await prisma.courseParticipantLink.findUnique({ where: { id: failedRow.participantLinkId! } });
  ok("S2 send error: FAILED + minted link PRESERVED (never revoked on unknown delivery)",
    r2.failed === 1 && r2.sent === 1 && failedRow.status === "FAILED" && failedLink?.revokedAt === null && sentRow.status === "SENT",
    JSON.stringify(r2));

  // S3 crash recovery: stale SENDING swept to FAILED with ids, NO resend; fresh SENDING untouched
  const f3 = await fixture("s3");
  const staleRow = await f3.mk(f3.mA.id, "ROUND_OPEN");
  const freshRow = await f3.mk(f3.mB.id, "ROUND_OPEN");
  for (const [row, ageMin] of [[staleRow, 90], [freshRow, 0]] as const) {
    await prisma.$transaction(async (tx) => {
      await tx.courseOutboxNotice.updateMany({ where: { id: row.id, status: "PENDING" }, data: { status: "SENDING", claimedAt: new Date() } });
      const { tokenHash } = generateParticipantToken();
      const link = await tx.courseParticipantLink.create({ data: { membershipId: row.membershipId, tokenHash } });
      await tx.courseOutboxNotice.update({ where: { id: row.id }, data: { participantLinkId: link.id } });
    });
    if (ageMin) await prisma.courseOutboxNotice.update({ where: { id: row.id }, data: { claimedAt: new Date(Date.now() - ageMin * 60_000) } });
  }
  const msgs3: any[] = [];
  const swept = await requeueStaleSending(prisma, { olderThanMinutes: 30 });
  const staleAfter = await prisma.courseOutboxNotice.findUnique({ where: { id: staleRow.id } });
  const freshAfter = await prisma.courseOutboxNotice.findUnique({ where: { id: freshRow.id } });
  const staleLink = await prisma.courseParticipantLink.findUnique({ where: { id: staleAfter!.participantLinkId! } });
  const r3 = await dispatchPendingNotices(prisma, { send: async (m: any) => { msgs3.push(m); } }, { webappUrl: "https://proof.local" });
  ok("S3 stale sweep: old SENDING -> FAILED surfaced for reconciliation, link preserved, NO resend; fresh SENDING untouched",
    swept.length === 1 && swept[0].id === staleRow.id && staleAfter!.status === "FAILED" && staleLink!.revokedAt === null &&
    freshAfter!.status === "SENDING" && r3.sent === 0 && msgs3.length === 0,
    `swept=${swept.length} stale=${staleAfter!.status} fresh=${freshAfter!.status} sent=${r3.sent}`);

  // S4 lost-ack: delivered then throw -> FAILED, link VALID, and NO automatic resend later
  const f4 = await fixture("s4");
  const row4 = await f4.mk(f4.mA.id, "ROUND_OPEN");
  const delivered4: any[] = [];
  await dispatchPendingNotices(prisma, { send: async (m: any) => { delivered4.push(m); throw new Error("ack lost after send"); } }, { webappUrl: "https://proof.local" });
  const after4 = await prisma.courseOutboxNotice.findUnique({ where: { id: row4.id } });
  const link4 = await prisma.courseParticipantLink.findUnique({ where: { id: after4!.participantLinkId! } });
  const r4b = await dispatchPendingNotices(prisma, { send: async (m: any) => { delivered4.push(m); } }, { webappUrl: "https://proof.local" });
  ok("S4 lost-ack: delivered msg, FAILED row, link STILL VALID, no blind auto-retry (anti-duplicate)",
    delivered4.length === 1 && after4!.status === "FAILED" && link4!.revokedAt === null && r4b.sent === 0,
    `delivered=${delivered4.length} status=${after4!.status} linkLive=${link4!.revokedAt === null} resend=${r4b.sent}`);

  // S5 concurrency
  const f5 = await fixture("s5");
  await f5.mk(f5.mA.id, "ROUND_OPEN"); await f5.mk(f5.mB.id, "ROUND_OPEN");
  const sent5: any[] = [];
  const slow = { send: async (m: any) => { await delay(150); sent5.push(m); } };
  const [ra, rb] = await Promise.all([
    dispatchPendingNotices(prisma, slow, { webappUrl: "https://proof.local" }),
    dispatchPendingNotices(prisma, slow, { webappUrl: "https://proof.local" }),
  ]);
  const perRecipient = sent5.reduce((acc: any, m) => ((acc[m.to] = (acc[m.to] ?? 0) + 1), acc), {});
  ok("S5 concurrent dispatchers: claim CAS, 1 email/recipient", sent5.length === 2 && Object.values(perRecipient).every((n: any) => n === 1) && ra.sent + rb.sent === 2, `sent=${ra.sent}+${rb.sent}`);

  // S7 deliberate requeue after reconciliation: fresh link minted, OLD link stays valid (duplicate-worst-case, never dead link)
  const rq = await requeueFailedNotices(prisma, [row4.id]);
  const row4b = await prisma.courseOutboxNotice.findUnique({ where: { id: row4.id } });
  const msgs7: any[] = [];
  const r7 = await dispatchPendingNotices(prisma, { send: async (m: any) => { msgs7.push(m); } }, { webappUrl: "https://proof.local" });
  const after7 = await prisma.courseOutboxNotice.findUnique({ where: { id: row4.id } });
  const oldLink = await prisma.courseParticipantLink.findUnique({ where: { id: link4!.id } });
  ok("S7 manual requeue: FAILED->PENDING CAS, resend mints FRESH link, original link stays valid",
    rq.requeued === 1 && row4b!.status === "PENDING" && r7.sent === 1 && msgs7.length === 1 &&
    after7!.status === "SENT" && after7!.participantLinkId !== link4!.id && oldLink!.revokedAt === null,
    `requeued=${rq.requeued} newLink=${after7!.participantLinkId} oldLink=${link4!.id} oldLive=${oldLink!.revokedAt === null}`);

  // S8 requeue guard: SENT row cannot be re-armed
  const rq8 = await requeueFailedNotices(prisma, [row4.id]);
  const after8 = await prisma.courseOutboxNotice.findUnique({ where: { id: row4.id } });
  ok("S8 requeue CAS guard: SENT row not re-armed (no accidental duplicate)", rq8.requeued === 0 && after8!.status === "SENT", `requeued=${rq8.requeued}`);

  console.log(`RESULT proof-send.ts: ${failures} failure(s)`);
  if (failures > 0) process.exitCode = 1;
}
void main().finally(() => prisma.$disconnect());
