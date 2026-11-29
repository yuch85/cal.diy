import { createHash } from "crypto";

import { prisma } from "@calcom/prisma";
import type { AvailabilitySlot, CoursePhase } from "@calcom/prisma/enums";

// Minimal db client shape so handlers can run the solver inside their
// serializable transaction (validation reads and writes on one snapshot).
export type CourseDb = Pick<
  typeof prisma,
  | "courseMembership"
  | "courseLesson"
  | "phaseAvailability"
  | "phaseSchedulingRound"
  | "phaseTimeProposal"
  | "phaseTimeProposalResponse"
  | "phaseOfferedDate"
  | "courseCohort"
>;

import { getOrCreateRound } from "./auth";
import { nowInCohort } from "./cohortTime";
import { isWorkingDay } from "./sgHolidays";

export type PoolEntry = {
  // YYYY-MM-DD, wall-clock in the cohort timezone.
  date: string;
  // Standard block, or null for an accepted custom-time proposal.
  slot: AvailabilitySlot | null;
  // Minutes since midnight, cohort wall-clock.
  startMin: number;
  endMin: number;
  // Set when this entry comes from an accepted PhaseTimeProposal.
  proposalId?: number;
};

export type LessonSlotAssignment = {
  lessonId: number;
  date: string;
  slot: AvailabilitySlot | null;
  startMin: number;
  endMin: number;
  proposalId?: number;
};

// A real occupied time range (a held/delivered session), wall-clock in
// the cohort timezone. New assignments must never overlap one on the
// same date - chronological ordering alone does not guarantee this
// (a 2-hour held session at 10:00 overlaps an 11:00 candidate).
export type BusyInterval = {
  date: string;
  startMin: number;
  endMin: number;
};

export function intervalsOverlap(a: { startMin: number; endMin: number }, b: { startMin: number; endMin: number }): boolean {
  return a.startMin < b.endMin && b.startMin < a.endMin;
}

type LessonForSearch = {
  id: number;
  position: number;
  // Minutes. A standard AM/PM mark authorises exactly its own block (90
  // minutes), so an item longer than the block can never use one: it
  // needs a custom-time proposal that every compulsory attendee answered
  // yes to for that exact time. A shorter item starts at the block start
  // and ends after its own length, wholly inside what everyone marked.
  length: number;
  requiredObserverIds: number[];
};

// The real interval an item occupies in a pool entry, or null when the
// entry cannot host it (item longer than the time everyone agreed to).
export function itemInterval(length: number, e: { startMin: number; endMin: number; proposalId?: number }):
  | { startMin: number; endMin: number }
  | null {
  const room = e.endMin - e.startMin;
  if (length > room) return null;
  // A custom-time proposal fixes the exact agreed time: keep it whole.
  if (e.proposalId != null) return { startMin: e.startMin, endMin: e.endMin };
  return { startMin: e.startMin, endMin: e.startMin + length };
}

export const SLOT_MINUTES = {
  AM: { startMin: 10 * 60, endMin: 11 * 60 + 30 },
  PM: { startMin: 15 * 60, endMin: 16 * 60 + 30 },
} as const;

function orderKey(e: { date: string; startMin: number }): string {
  return `${e.date} ${String(e.startMin).padStart(4, "0")}`;
}

// Pure ordered search: assign each lesson (teaching order) a pool entry
// such that entries strictly increase in chronological order and - by
// DEFAULT - dates are distinct (CONFIRMED YC 29 Nov 2026: "Separate
// days"). An explicit admin override (allowSameDay, YC same thread:
// "that's a default proposal in principle I can reschedule it to same
// day") may place two sessions on one date; chronological order still
// holds, so no overlap is possible. Chronological DFS with backtracking:
// finds a valid ordered subset whenever one exists instead of reporting
// a false conflict from a greedy first-X pick.
//
// Feasibility per entry kind:
// - standard AM/PM slot: every required observer of the lesson marked
//   that (date, slot) in their phase-wide availability;
// - accepted custom-time proposal: every required observer answered
//   available=true on that exact proposal (an AM/PM tick never counts
//   as agreement to a shifted time, YC 29 Nov 2026).
export function searchAssignment(
  lessons: LessonForSearch[],
  pool: PoolEntry[],
  feas: {
    observerMarks: Map<number, Set<string>>;
    observerProposalYes: Map<number, Set<number>>;
  },
  opts: { allowSameDay?: boolean; minOrder?: string; busy?: BusyInterval[] } = {}
): LessonSlotAssignment[] | null {
  const result: LessonSlotAssignment[] = [];
  const usedDates = new Set<string>();
  const busyByDate = new Map<string, BusyInterval[]>();
  for (const b of opts.busy ?? []) {
    const list = busyByDate.get(b.date) ?? [];
    list.push(b);
    busyByDate.set(b.date, list);
  }
  const chosenByDate = new Map<string, { startMin: number; endMin: number }[]>();

  function overlapsExisting(e: { date: string; startMin: number; endMin: number }): boolean {
    const hit = (list: { startMin: number; endMin: number }[] | undefined) =>
      (list ?? []).some((o) => intervalsOverlap(e, o));
    return hit(busyByDate.get(e.date)) || hit(chosenByDate.get(e.date));
  }

  function feasible(lesson: LessonForSearch, e: PoolEntry): boolean {
    if (e.proposalId != null) {
      return lesson.requiredObserverIds.every((id) => feas.observerProposalYes.get(id)?.has(e.proposalId!));
    }
    const key = `${e.date}#${e.slot}`;
    return lesson.requiredObserverIds.every((id) => feas.observerMarks.get(id)?.has(key));
  }

  function dfs(lessonIdx: number, minOrder: string): boolean {
    if (lessonIdx === lessons.length) return true;
    const lesson = lessons[lessonIdx];
    for (const e of pool) {
      if (!opts.allowSameDay && usedDates.has(e.date)) continue;
      if (orderKey(e) <= minOrder) continue;
      // Real interval overlap: never collide with a held session or with
      // another chosen session on the same date (possible under the
      // explicit same-day override).
      const iv = itemInterval(lesson.length, e);
      if (!iv) continue;
      if (overlapsExisting({ date: e.date, ...iv })) continue;
      if (!feasible(lesson, e)) continue;
      usedDates.add(e.date);
      const chosen = chosenByDate.get(e.date) ?? [];
      chosen.push({ startMin: iv.startMin, endMin: iv.endMin });
      chosenByDate.set(e.date, chosen);
      result.push({
        lessonId: lesson.id,
        date: e.date,
        slot: e.slot,
        startMin: iv.startMin,
        endMin: iv.endMin,
        proposalId: e.proposalId,
      });
      if (dfs(lessonIdx + 1, orderKey(e))) return true;
      result.pop();
      usedDates.delete(e.date);
      chosen.pop();
    }
    return false;
  }

  return dfs(0, opts.minOrder ?? "") ? result : null;
}

// Common pool: standard (date, slot) marks shared by EVERY compulsory
// membership (students + instructor) at the round's current revision,
// plus every ACCEPTED custom-time proposal at the current revision
// (common by construction: acceptance required all compulsory attendees
// to confirm the exact time).
export async function computeCommonPool(
  cohortId: number,
  phase: CoursePhase,
  db: CourseDb = prisma
): Promise<PoolEntry[]> {
  const round = await getOrCreateRound(cohortId, phase, db);
  // The instructor-defined offered set bounds EVERY pool source when it
  // is defined (review finding, 29 Nov 2026): mark-derived common slots,
  // stale marks written before the set changed, and accepted custom-time
  // proposals on dates no longer offered all drop out here, so the
  // solver, the override path and the confirm-time recompute all see
  // the same bounded universe. Undefined set = no bound (provisional
  // window is a display default only, never a solver constraint).
  const offeredRows = await db.phaseOfferedDate.findMany({
    where: { cohortId, phase },
    select: { date: true },
  });
  const offered = offeredRows.length > 0 ? new Set(offeredRows.map((o) => o.date.toISOString().slice(0, 10))) : null;
  // With no defined set the pool is unbounded by the set, but not
  // unbounded in time: weekend/holiday/past entries written before the
  // write-time gates existed can still sit in the DB, so the pool
  // applies the same working-day + not-past floor (cohort timezone) the
  // gates enforce. A defined set already satisfies the floor (its
  // dates are validated at write).
  const { date: cohortToday } = await nowInCohort(cohortId, db);
  const floorOk = (date: string): boolean => {
    if (date < cohortToday) return false;
    return isWorkingDay(date);
  };
  const compulsory = await db.courseMembership.findMany({
    where: { cohortId, role: { in: ["STUDENT", "INSTRUCTOR"] } },
    select: { id: true },
  });
  const entries: PoolEntry[] = [];

  if (compulsory.length > 0) {
    const marks = await db.phaseAvailability.findMany({
      where: { cohortId, phase, revision: round.revision, membershipId: { in: compulsory.map((c) => c.id) } },
      select: { membershipId: true, date: true, slot: true },
    });
    const byMembership = new Map<number, Set<string>>();
    for (const m of marks) {
      const key = `${m.date.toISOString().slice(0, 10)}#${m.slot}`;
      const set = byMembership.get(m.membershipId) ?? new Set<string>();
      set.add(key);
      byMembership.set(m.membershipId, set);
    }
    const first = byMembership.get(compulsory[0].id) ?? new Set<string>();
    for (const k of Array.from(first).filter((k) => compulsory.every((c) => byMembership.get(c.id)?.has(k)))) {
      const [date, slot] = k.split("#") as [string, AvailabilitySlot];
      if (offered ? !offered.has(date) : !floorOk(date)) continue;
      entries.push({ date, slot, ...SLOT_MINUTES[slot] });
    }
  }

  const proposals = await db.phaseTimeProposal.findMany({
    where: { cohortId, phase, revision: round.revision, state: "ACCEPTED" },
    select: { id: true, date: true, startTime: true, endTime: true },
  });
  for (const p of proposals) {
    const pDate = p.date.toISOString().slice(0, 10);
    if (offered ? !offered.has(pDate) : !floorOk(pDate)) continue;
    entries.push({
      date: pDate,
      slot: null,
      startMin: p.startTime.getUTCHours() * 60 + p.startTime.getUTCMinutes(),
      endMin: p.endTime.getUTCHours() * 60 + p.endTime.getUTCMinutes(),
      proposalId: p.id,
    });
  }

  return entries.sort((a, b) => orderKey(a).localeCompare(orderKey(b)));
}

// Full assignment for a phase: common pool intersected with per-lesson
// required-observer availability. lessonsToAssign restricts the search
// to remaining lessons on a re-flow (held sessions stay as history);
// minOrder then keeps the remaining sequence after the last held slot.
// Returns null when no complete ordered assignment exists (real
// conflict, after exhaustive search).
export async function computePhaseAssignment(
  cohortId: number,
  phase: CoursePhase,
  opts: { allowSameDay?: boolean; minOrder?: string; lessonsToAssign?: number[]; busy?: BusyInterval[] } = {},
  db: CourseDb = prisma
): Promise<LessonSlotAssignment[] | null> {
  const round = await getOrCreateRound(cohortId, phase, db);
  const pool = await computeCommonPool(cohortId, phase, db);

  const lessons = await db.courseLesson.findMany({
    where: { cohortId, phase, ...(opts.lessonsToAssign ? { id: { in: opts.lessonsToAssign } } : {}) },
    include: { requiredAttendees: { select: { membershipId: true } } },
    orderBy: [{ sequence: "asc" }, { position: "asc" }, { id: "asc" }],
  });

  const observerIds = Array.from(new Set(lessons.flatMap((l) => l.requiredAttendees.map((r) => r.membershipId))));
  const observerRows = observerIds.length
    ? await db.phaseAvailability.findMany({
        where: { cohortId, phase, revision: round.revision, membershipId: { in: observerIds } },
        select: { membershipId: true, date: true, slot: true },
      })
    : [];
  const observerMarks = new Map<number, Set<string>>();
  for (const r of observerRows) {
    const key = `${r.date.toISOString().slice(0, 10)}#${r.slot}`;
    const set = observerMarks.get(r.membershipId) ?? new Set<string>();
    set.add(key);
    observerMarks.set(r.membershipId, set);
  }

  const proposalYesRows = observerIds.length
    ? await db.phaseTimeProposalResponse.findMany({
        where: { membershipId: { in: observerIds }, available: true, proposal: { cohortId, phase, state: "ACCEPTED" } },
        select: { membershipId: true, proposalId: true },
      })
    : [];
  const observerProposalYes = new Map<number, Set<number>>();
  for (const r of proposalYesRows) {
    const set = observerProposalYes.get(r.membershipId) ?? new Set<number>();
    set.add(r.proposalId);
    observerProposalYes.set(r.membershipId, set);
  }

  return searchAssignment(
    lessons.map((l) => ({
      id: l.id,
      position: l.position,
      length: l.length,
      requiredObserverIds: l.requiredAttendees.map((r) => r.membershipId),
    })),
    pool,
    { observerMarks, observerProposalYes },
    opts
  );
}

// Stable identity of a proposed assignment set. proposeSchedule returns
// this hash; confirmSchedule requires it back so the instructor confirms
// the exact set they reviewed - if marks changed in between, the
// recomputed set differs and confirmation is rejected, never silently
// swapped (review finding, 29 Nov 2026).
export function hashProposal(assignment: LessonSlotAssignment[]): string {
  const normalized = assignment
    .map((a) => `${a.lessonId}@${a.date}#${a.slot ?? "custom"}#${a.startMin}-${a.endMin}#${a.proposalId ?? ""}`)
    .sort()
    .join("|");
  return createHash("sha256").update(normalized).digest("hex");
}

// Minutes-since-midnight ordering key used to keep a re-flow after the
// last held session.
export function assignmentOrderKey(date: Date, startTime: Date): string {
  return `${date.toISOString().slice(0, 10)} ${String(startTime.getUTCHours() * 60 + startTime.getUTCMinutes()).padStart(4, "0")}`;
}
