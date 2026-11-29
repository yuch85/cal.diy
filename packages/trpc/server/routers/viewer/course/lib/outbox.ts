// Notification outbox (README "Notifications"). Pure planners plus a
// dedupe-safe writer. DB rows only: nothing in this file sends anything.
// Payloads carry no raw participant tokens; links are issued at send time.

export type NoticeKind = "ROUND_OPEN" | "CONFIRM_SUMMARY";

export type Recipient = { membershipId: number; email: string | null };

export type SessionSummary = {
  lessonId: number;
  position: number;
  title: string;
  date: string; // YYYY-MM-DD in cohort timezone
  startMin: number;
  endMin: number;
};

export type OutboxRow = {
  cohortId: number;
  roundId: number;
  revision: number;
  membershipId: number;
  kind: NoticeKind;
  payload: Record<string, unknown>;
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
export function planRoundOpenNotices(base: Base, recipients: Recipient[]): OutboxRow[] {
  return reachable(recipients).map((r) => ({
    cohortId: base.cohortId,
    roundId: base.roundId,
    revision: base.revision,
    membershipId: r.membershipId,
    kind: "ROUND_OPEN" as const,
    payload: { phase: base.phase },
  }));
}

// One consolidated summary of ALL affected sessions per recipient.
export function planConfirmSummaryNotices(
  base: Base,
  recipients: Recipient[],
  sessions: SessionSummary[]
): OutboxRow[] {
  const ordered = [...sessions].sort((a, b) =>
    a.date === b.date ? a.startMin - b.startMin : a.date < b.date ? -1 : 1
  );
  return reachable(recipients).map((r) => ({
    cohortId: base.cohortId,
    roundId: base.roundId,
    revision: base.revision,
    membershipId: r.membershipId,
    kind: "CONFIRM_SUMMARY" as const,
    payload: { phase: base.phase, sessions: ordered },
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
