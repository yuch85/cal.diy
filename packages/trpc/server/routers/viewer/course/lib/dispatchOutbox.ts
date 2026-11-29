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
//   3. Success -> SENT + sentAt. ANY send error -> FAILED, and the
//      minted link is NEVER revoked: a lost ack after the transport
//      accepted the message would otherwise kill the link inside a
//      delivered email. Delivery is unknown on error, so nothing is
//      retried automatically (YC's anti-duplicate rule); reconciliation
//      is explicit - requeueStaleSending surfaces crash-stuck rows and
//      requeueFailedNotices re-arms a row only by a deliberate call.
// A row with no recipient email is SKIPPED under the same PENDING CAS
// (name-only participants are reached through the instructor).
// This mechanism does not claim exactly-once: a crash between a
// successful send and the SENT settle leaves a FAILED row for a notice
// that WAS delivered; the manual requeue path is where that is
// reconciled against the transport's own record, never silently.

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
      const cas = await db.courseOutboxNotice.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: { status: "SKIPPED" },
      });
      if (cas.count === 1) skipped++;
      continue;
    }
    const claim = await db.$transaction(async (tx) => {
      const cas = await tx.courseOutboxNotice.updateMany({
        where: { id: row.id, status: "PENDING" },
        data: { status: "SENDING", claimedAt: new Date() },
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
      // Unknown delivery: the link stays valid; the row needs explicit
      // reconciliation, never an automatic blind retry.
      await db.courseOutboxNotice.update({ where: { id: row.id }, data: { status: "FAILED" } });
      failed++;
    }
  }
  return { sent, failed, skipped };
}

// Minimum staleness the reaper accepts: a live dispatch may be slow, and
// sweeping a row whose send is actually in flight, then re-arming it,
// would duplicate the notice. The age is a floor in code, not a
// convention; choose operational ages well above it.
export const MIN_STALE_SENDING_MINUTES = 30;

// Crash recovery: a dispatcher that died between claim and settle leaves
// rows in SENDING. They are NOT retried (a post-send crash means the
// notice may already be delivered; YC's anti-duplicate rule forbids a
// blind resend). This moves stale rows to FAILED and returns them with
// their link ids so an operator can reconcile each against the
// transport's own delivery record; requeueFailedNotices then re-arms
// only the ones confirmed undelivered. The age threshold should be
// generous (orders of magnitude over a normal dispatch) so a slow but
// healthy dispatch is never swept.
export async function requeueStaleSending(
  db: DispatchDb,
  opts: { olderThanMinutes: number; now?: Date }
): Promise<{ id: number; membershipId: number; participantLinkId: number | null }[]> {
  const minutes = Math.max(opts.olderThanMinutes, MIN_STALE_SENDING_MINUTES);
  const cutoff = new Date((opts.now ?? new Date()).getTime() - minutes * 60_000);
  const stale = await db.courseOutboxNotice.findMany({
    where: { status: "SENDING", claimedAt: { lt: cutoff } },
    select: { id: true, membershipId: true, participantLinkId: true },
  });
  const swept: { id: number; membershipId: number; participantLinkId: number | null }[] = [];
  for (const row of stale as unknown as { id: number; membershipId: number; participantLinkId: number | null }[]) {
    const cas = await db.courseOutboxNotice.updateMany({
      where: { id: row.id, status: "SENDING" },
      data: { status: "FAILED" },
    });
    if (cas.count === 1) swept.push(row);
  }
  return swept;
}

// Explicit manual requeue after reconciliation: only call for rows whose
// notice is confirmed UNDELIVERED (transport log, provider console). The
// next dispatch mints a fresh link; the earlier minted link stays valid
// so a notice that WAS in fact delivered keeps working even if the
// reconciliation was wrong - a duplicate is then the only harm, never a
// dead link in someone's inbox.
export async function requeueFailedNotices(db: DispatchDb, noticeIds: number[]): Promise<{ requeued: number }> {
  let requeued = 0;
  for (const id of noticeIds) {
    const cas = await db.courseOutboxNotice.updateMany({
      where: { id, status: "FAILED" },
      data: { status: "PENDING" },
    });
    requeued += cas.count;
  }
  return { requeued };
}
