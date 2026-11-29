// Notification outbox (README "Notifications"). Pure planners plus a
// dedupe-safe writer. DB rows only: nothing in this file sends anything.
// Payloads carry no raw participant tokens; links are issued at send time.

import type { Prisma } from "@calcom/prisma/client";

export type NoticeKind = "ROUND_OPEN" | "CONFIRM_SUMMARY";

export type Recipient = { membershipId: number; email: string | null };

export type SessionSummary = {
  lessonId: number;
  position: number;
  sequence?: number;
  kind?: "LESSON" | "EVENT";
  title: string;
  date: string; // YYYY-MM-DD in cohort timezone
  startMin: number;
  endMin: number;
};

// State of the phase AFTER the confirm (author contract, 29 Nov 2026):
// upcoming rows in full, delivered (HELD) sessions as a count only, and
// deliberately dropped (CANCELLED) lessons named in one line.
export type PhaseSummary = {
  upcoming: SessionSummary[];
  heldCount: number;
  cancelled: { position: number; sequence?: number; kind?: "LESSON" | "EVENT"; title: string }[];
};

export type OutboxRow = {
  cohortId: number;
  roundId: number;
  revision: number;
  membershipId: number;
  kind: NoticeKind;
  payload: Prisma.InputJsonValue;
};

type Base = { cohortId: number; roundId: number; revision: number; phase: "BASIC" | "ADVANCED" };

// Recipients without an email cannot be notified by email; their row is
// still planned (status stays PENDING for a later channel) only when they
// have an email. Name-only participants are reached through the instructor.
const reachable = (rs: Recipient[]) => {
  const seen = new Set<number>();
  return rs.filter((r) => {
    if (!r.email || seen.has(r.membershipId)) return false;
    seen.add(r.membershipId);
    return true;
  });
};

// One everyone-notice per change round (revision), one row per recipient.
// The recipient's own portal link is resolved at distribution time (a
// separate, user-approved step); the row only marks that one is needed.
export function planRoundOpenNotices(base: Base, recipients: Recipient[]): OutboxRow[] {
  return reachable(recipients).map((r) => ({
    cohortId: base.cohortId,
    roundId: base.roundId,
    revision: base.revision,
    membershipId: r.membershipId,
    kind: "ROUND_OPEN" as const,
    payload: { phase: base.phase, repoll: true, portalLink: "PLACEHOLDER_RESOLVED_AT_SEND" },
  }));
}

// One consolidated summary per recipient.
export function planConfirmSummaryNotices(base: Base, recipients: Recipient[], summary: PhaseSummary): OutboxRow[] {
  const ord = (x: { position: number; sequence?: number }) => x.sequence ?? x.position;
  const upcoming = [...summary.upcoming].sort((a, b) =>
    ord(a) !== ord(b) ? ord(a) - ord(b) : a.date < b.date ? -1 : a.date > b.date ? 1 : a.startMin - b.startMin
  );
  const cancelled = [...summary.cancelled].sort((a, b) => ord(a) - ord(b));
  return reachable(recipients).map((r) => ({
    cohortId: base.cohortId,
    roundId: base.roundId,
    revision: base.revision,
    membershipId: r.membershipId,
    kind: "CONFIRM_SUMMARY" as const,
    payload: {
      phase: base.phase,
      upcoming,
      heldCount: summary.heldCount,
      cancelled,
      portalLink: "PLACEHOLDER_RESOLVED_AT_SEND",
    },
  }));
}

type OutboxDb = {
  courseOutboxNotice: {
    createMany: (args: { data: OutboxRow[]; skipDuplicates: true }) => Promise<{ count: number }>;
  };
};

// Idempotent: the (roundId, revision, membershipId, kind) unique index
// plus skipDuplicates makes a retry or duplicate request write nothing new.
export async function writeOutbox(db: OutboxDb, rows: OutboxRow[]) {
  if (rows.length === 0) return { count: 0 };
  return db.courseOutboxNotice.createMany({ data: rows, skipDuplicates: true });
}
