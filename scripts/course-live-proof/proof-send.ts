// Lane C sender proof (PR15 0627521): real-DB dispatch behavior with an INJECTED recording mailer.
// No external sends: the mailer only records. Exits nonzero on failure.
import { prisma } from "./stubs/prisma";
const SRC = process.env.COURSE_SRC ?? "/tmp/caldiy-review";
const { dispatchPendingNotices } = await import(`${SRC}/packages/trpc/server/routers/viewer/course/lib/dispatchOutbox`);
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

  // S1 happy path: 4 emailable + 1 name-only row
  const f1 = await fixture("s1");
  await f1.mk(f1.mA.id, "ROUND_OPEN"); await f1.mk(f1.mB.id, "ROUND_OPEN"); await f1.mk(f1.mC.id, "ROUND_OPEN");
  await f1.mk(f1.mA.id, "CONFIRM_SUMMARY"); await f1.mk(f1.mB.id, "CONFIRM_SUMMARY");
  const sentMsgs: { to: string; subject: string; text: string }[] = [];
  const mailer1 = { send: async (m: any) => { sentMsgs.push(m); } };
  const r1 = await dispatchPendingNotices(prisma, mailer1, { webappUrl: "https://proof.local" });
  const rows1 = await prisma.courseOutboxNotice.findMany({ where: { cohortId: f1.cohort.id } });
  const links1 = await prisma.courseParticipantLink.findMany({ where: { membership: { cohortId: f1.cohort.id } } });
  const tokens1 = sentMsgs.map((m) => m.text.match(/\/course\/join\/([A-Za-z0-9_-]+)/)?.[1] ?? "");
  const hashLeak = links1.filter((l) => tokens1.includes(l.tokenHash));
  ok("S1 dispatch settles rows: 4 SENT+sentAt, 1 SKIPPED, counts match",
    r1.sent === 4 && r1.skipped === 1 && r1.failed === 0 &&
    rows1.filter((r) => r.status === "SENT" && r.sentAt && r.participantLinkId).length === 4 &&
    rows1.filter((r) => r.status === "SKIPPED").length === 1,
    JSON.stringify(r1));
  ok("S1 raw token only in email body; DB stores hash (no raw token in link rows)",
    sentMsgs.length === 4 && tokens1.every((t) => t.length > 20) && links1.length === 4 && hashLeak.length === 0 &&
    links1.every((l) => l.revokedAt === null),
    `msgs=${sentMsgs.length} links=${links1.length} hashLeak=${hashLeak.length}`);

  // S6 idempotent re-run: nothing PENDING left
  const r6 = await dispatchPendingNotices(prisma, mailer1, { webappUrl: "https://proof.local" });
  ok("S6 re-run sends nothing (idempotent)", r6.sent === 0 && r6.failed === 0 && r6.skipped === 0 && sentMsgs.length === 4, JSON.stringify(r6));

  // S2 send failure: one recipient's mailer throws -> FAILED + its own link revoked; other SENT
  const f2 = await fixture("s2");
  await f2.mk(f2.mA.id, "ROUND_OPEN"); await f2.mk(f2.mB.id, "ROUND_OPEN");
  const mailer2 = { send: async (m: any) => { if (m.to.includes("s2b@")) throw new Error("SMTP down"); } };
  const r2 = await dispatchPendingNotices(prisma, mailer2, { webappUrl: "https://proof.local" });
  const rows2 = await prisma.courseOutboxNotice.findMany({ where: { cohortId: f2.cohort.id }, include: { membership: true } });
  const failedRow = rows2.find((r) => r.membership.id === f2.mB.id)!;
  const sentRow = rows2.find((r) => r.membership.id === f2.mA.id)!;
  const failedLink = await prisma.courseParticipantLink.findUnique({ where: { id: failedRow.participantLinkId! } });
  const sentLink = await prisma.courseParticipantLink.findUnique({ where: { id: sentRow.participantLinkId! } });
  ok("S2 failed send: row FAILED, exactly its minted link revoked, other recipient unaffected",
    r2.failed === 1 && r2.sent === 1 && failedRow.status === "FAILED" && failedLink?.revokedAt !== null &&
    sentRow.status === "SENT" && sentLink?.revokedAt === null,
    JSON.stringify(r2));

  // S3 crash boundary: claim tx committed (SENDING + live link) then "process died" before send
  const f3 = await fixture("s3");
  const row3 = await f3.mk(f3.mA.id, "ROUND_OPEN");
  await prisma.$transaction(async (tx) => {
    await tx.courseOutboxNotice.updateMany({ where: { id: row3.id, status: "PENDING" }, data: { status: "SENDING" } });
    const { tokenHash } = generateParticipantToken();
    const link = await tx.courseParticipantLink.create({ data: { membershipId: f3.mA.id, tokenHash } });
    await tx.courseOutboxNotice.update({ where: { id: row3.id }, data: { participantLinkId: link.id } });
  });
  const msgs3: any[] = [];
  const r3 = await dispatchPendingNotices(prisma, { send: async (m: any) => { msgs3.push(m); } }, { webappUrl: "https://proof.local" });
  const after3 = await prisma.courseOutboxNotice.findUnique({ where: { id: row3.id } });
  const link3 = await prisma.courseParticipantLink.findUnique({ where: { id: after3!.participantLinkId! } });
  ok("S3 crashed-claim row is STRANDED: stays SENDING, never retried, minted link stays live but was never emailed",
    r3.sent === 0 && r3.failed === 0 && after3!.status === "SENDING" && link3!.revokedAt === null && msgs3.length === 0,
    `status=${after3!.status} linkLive=${link3!.revokedAt === null} msgs=${msgs3.length}`);

  // S4 unknown delivery: mailer DELIVERS then throws (lost ack) -> row FAILED, delivered link REVOKED
  const f4 = await fixture("s4");
  const row4 = await f4.mk(f4.mA.id, "ROUND_OPEN");
  const delivered4: any[] = [];
  const r4 = await dispatchPendingNotices(prisma, { send: async (m: any) => { delivered4.push(m); throw new Error("ack lost after send"); } }, { webappUrl: "https://proof.local" });
  const after4 = await prisma.courseOutboxNotice.findUnique({ where: { id: row4.id } });
  const link4 = await prisma.courseParticipantLink.findUnique({ where: { id: after4!.participantLinkId! } });
  ok("S4 lost-ack: message DELIVERED but row FAILED and the delivered link is revoked (uncertain-delivery hazard)",
    r4.failed === 1 && delivered4.length === 1 && after4!.status === "FAILED" && link4!.revokedAt !== null,
    `delivered=${delivered4.length} status=${after4!.status} revoked=${link4!.revokedAt !== null}`);

  // S5 concurrent dispatchers, slow mailer: exactly one email per recipient
  const f5 = await fixture("s5");
  await f5.mk(f5.mA.id, "ROUND_OPEN"); await f5.mk(f5.mB.id, "ROUND_OPEN");
  const sent5: any[] = [];
  const slow = { send: async (m: any) => { await delay(150); sent5.push(m); } };
  const [ra, rb] = await Promise.all([
    dispatchPendingNotices(prisma, slow, { webappUrl: "https://proof.local" }),
    dispatchPendingNotices(prisma, slow, { webappUrl: "https://proof.local" }),
  ]);
  const perRecipient = sent5.reduce((acc: any, m) => ((acc[m.to] = (acc[m.to] ?? 0) + 1), acc), {});
  ok("S5 concurrent dispatchers: claim CAS prevents duplicates (1 email/recipient)",
    sent5.length === 2 && Object.values(perRecipient).every((n: any) => n === 1) && ra.sent + rb.sent === 2,
    `sent=${ra.sent}+${rb.sent} msgs=${sent5.length}`);

  console.log(`RESULT proof-send.ts: ${failures} failure(s)`);
  if (failures > 0) process.exitCode = 1;
}
void main().finally(() => prisma.$disconnect());
