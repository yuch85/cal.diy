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

// Whole-course state, built only when EVERY lesson of the cohort has an
// assignment (nothing left to schedule). Phase summaries use the same
// shape as a per-phase confirm summary.
export type CourseSummary = { BASIC: PhaseSummary; ADVANCED: PhaseSummary };

export type CourseLessonState = {
  phase: "BASIC" | "ADVANCED";
  id: number;
  position: number;
  sequence?: number;
  kind?: "LESSON" | "EVENT";
  title: string;
  assignment: { date: string; startMin: number; endMin: number; status: "SCHEDULED" | "HELD" | "CANCELLED" } | null;
};

// Returns null unless the course is fully fixed: BOTH phases have at
// least one lesson (a phase whose lessons are not created yet means the
// course is not provisioned completely, so it is never "final") and no
// lesson is without an assignment. CANCELLED lessons count as settled
// (deliberately dropped), HELD as delivered. Derived from current state
// on every call, so it converges however often or late it runs.
export function buildCourseFinalSummary(lessons: CourseLessonState[]): CourseSummary | null {
  if (lessons.some((l) => l.assignment === null)) return null;
  if (!lessons.some((l) => l.phase === "BASIC") || !lessons.some((l) => l.phase === "ADVANCED")) return null;
  const out: CourseSummary = {
    BASIC: { upcoming: [], heldCount: 0, cancelled: [] },
    ADVANCED: { upcoming: [], heldCount: 0, cancelled: [] },
  };
  for (const l of lessons) {
    const a = l.assignment!;
    const ph = out[l.phase];
    if (a.status === "HELD") ph.heldCount += 1;
    else if (a.status === "CANCELLED") ph.cancelled.push({ position: l.position, sequence: l.sequence, kind: l.kind, title: l.title });
    else
      ph.upcoming.push({ lessonId: l.id, position: l.position, sequence: l.sequence, kind: l.kind, title: l.title, date: a.date, startMin: a.startMin, endMin: a.endMin });
  }
  for (const ph of [out.BASIC, out.ADVANCED]) {
    // Teaching order: sequence (events sit between lessons), else position.
    const ord = (x: { position: number; sequence?: number }) => x.sequence ?? x.position;
    ph.upcoming.sort((a, b) => ord(a) - ord(b));
    ph.cancelled.sort((a, b) => ord(a) - ord(b));
  }
  return out;
}

type CourseLessonDb = {
  courseLesson: {
    findMany: (args: {
      where: { cohortId: number };
      select: {
        id: true;
        phase: true;
        position: true;
        sequence: true;
        kind: true;
        title: true;
        assignment: { select: { date: true; startTime: true; endTime: true; status: true } };
      };
    }) => Promise<
      {
        id: number;
        phase: "BASIC" | "ADVANCED";
        position: number;
        sequence: number;
        kind: "LESSON" | "EVENT";
        title: string;
        assignment: { date: Date; startTime: Date; endTime: Date; status: "SCHEDULED" | "HELD" | "CANCELLED" } | null;
      }[]
    >;
  };
};

// Reads the whole cohort from the given client (use the confirm's own
// transaction client) and returns the final summary, or null.
export async function readCourseFinalSummary(db: CourseLessonDb, cohortId: number): Promise<CourseSummary | null> {
  const lessons = await db.courseLesson.findMany({
    where: { cohortId },
    select: {
      id: true,
      phase: true,
      position: true,
      sequence: true,
      kind: true,
      title: true,
      assignment: { select: { date: true, startTime: true, endTime: true, status: true } },
    },
  });
  return buildCourseFinalSummary(
    lessons.map((l) => ({
      phase: l.phase,
      id: l.id,
      position: l.position,
      sequence: l.sequence,
      kind: l.kind,
      title: l.title,
      assignment: l.assignment
        ? {
            date: l.assignment.date.toISOString().slice(0, 10),
            startMin: l.assignment.startTime.getUTCHours() * 60 + l.assignment.startTime.getUTCMinutes(),
            endMin: l.assignment.endTime.getUTCHours() * 60 + l.assignment.endTime.getUTCMinutes(),
            status: l.assignment.status,
          }
        : null,
    }))
  );
}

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
// When `course` is given (the confirm that fixed the last open lesson),
// the SAME single row per recipient carries the whole-course state
// (payload.scope = "COURSE_FINAL"), so a recipient never gets a phase
// summary and a final summary for one confirm. Rendering of the course
// block is not wired until the wording is approved.
export function planConfirmSummaryNotices(
  base: Base,
  recipients: Recipient[],
  summary: PhaseSummary,
  course?: CourseSummary | null
): OutboxRow[] {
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
      ...(course ? { scope: "COURSE_FINAL", course } : {}),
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
