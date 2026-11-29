// Outbox dispatcher: claims PENDING rows, mints each recipient's portal
// link at send time (raw token exists only in the email body; only its
// hash is stored), sends through an INJECTED mailer, and settles the row.
// Nothing here runs on its own: no cron, no trigger, no real transport is
// wired. Actual sending stays user-approved and wording-gated; this is
// the prepared mechanism only.
//
// Protocol per row:
//   1. ONE tx: CAS PENDING -> SENDING (exactly one dispatcher wins),
//      mint the link, record its id on the row.
//   2. Send outside the tx.
//   3. Success -> SENT + sentAt. Failure -> FAILED and the minted link
//      revoked (the capability it created never reaches anyone).
// A row with no recipient email is SKIPPED (name-only participants are
// reached through the instructor, per the outbox planner).

import { generateParticipantToken } from "./tokens";
import { renderNoticeEmail, type NoticePayload } from "./notify";

export type Mailer = { send: (m: { to: string; subject: string; text: string }) => Promise<void> };

export type DispatchDb = {
  courseOutboxNotice: {
    findMany: (args: unknown) => Promise<DispatchRow[]>;
    updateMany: (args: unknown) => Promise<{ count: number }>;
    update: (args: unknown) => Promise<unknown>;
  };
  courseParticipantLink: {
    create: (args: { data: { membershipId: number; tokenHash: string } }) => Promise<{ id: number }>;
    update: (args: unknown) => Promise<unknown>;
  };
  $transaction: <T>(fn: (tx: DispatchDb) => Promise<T>) => Promise<T>;
};

export type DispatchRow = {
  id: number;
  cohortId: number;
  kind: "ROUND_OPEN" | "CONFIRM_SUMMARY";
  payload: NoticePayload;
  membership: { id: number; displayName: string; email: string | null };
  cohort: { name: string; timezone: string };
};

export async function dispatchPendingNotices(
  db: DispatchDb,
  mailer: Mailer,
  opts: { webappUrl: string; cohortId?: number; limit?: number }
): Promise<{ sent: number; failed: number; skipped: number }> {
  const rows = await db.courseOutboxNotice.findMany({
    where: { status: "PENDING", ...(opts.cohortId ? { cohortId: opts.cohortId } : {}) },
    orderBy: { id: "asc" },
    take: opts.limit ?? 50,
    include: { membership: { select: { id: true, displayName: true, email: true } }, cohort: { select: { name: true, timezone: true } } },
  });
  let sent = 0, failed = 0, skipped = 0;
  for (const row of rows) {
    if (!row.membership.email) {
      await db.courseOutboxNotice.update({ where: { id: row.id }, data: { status: "SKIPPED" } });
      skipped++;
      continue;
    }
    const claim = await db.$transaction(async (tx) => {
      const cas = await tx.courseOutboxNotice.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: { status: "SENDING" },
      });
      if (cas.count === 0) return null;
      const { token, tokenHash } = generateParticipantToken();
      const link = await tx.courseParticipantLink.create({ data: { membershipId: row.membership.id, tokenHash } });
      await tx.courseOutboxNotice.update({ where: { id: row.id }, data: { participantLinkId: link.id } });
      return { token, linkId: link.id };
    });
    if (!claim) continue; // another dispatcher claimed it
    const msg = renderNoticeEmail(row.kind, row.payload, {
      recipientName: row.membership.displayName,
      cohortName: row.cohort.name,
      timezone: row.cohort.timezone,
      link: `${opts.webappUrl}/course/join/${claim.token}`,
    });
    try {
      await mailer.send({ to: row.membership.email, subject: msg.subject, text: msg.text });
      await db.courseOutboxNotice.update({ where: { id: row.id }, data: { status: "SENT", sentAt: new Date() } });
      sent++;
    } catch {
      await db.courseOutboxNotice.update({ where: { id: row.id }, data: { status: "FAILED" } });
      await db.courseParticipantLink.update({ where: { id: claim.linkId }, data: { revokedAt: new Date() } });
      failed++;
    }
  }
  return { sent, failed, skipped };
}
