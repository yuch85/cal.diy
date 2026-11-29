import { prisma } from "@calcom/prisma";
import type { AvailabilitySlot, CoursePhase } from "@calcom/prisma/enums";

import { getOrCreateRound } from "./auth";

export type SlotChoice = {
  // YYYY-MM-DD, wall-clock in the cohort timezone.
  date: string;
  slot: AvailabilitySlot;
};

export type LessonSlotAssignment = {
  lessonId: number;
  date: string;
  slot: AvailabilitySlot;
};

type LessonForSearch = {
  id: number;
  position: number;
  requiredObserverIds: number[];
};

// Pure ordered search: assign each lesson (teaching order) a (date, slot)
// from the pool such that every required observer of a lesson is
// available on its chosen slot, slots strictly increase in chronological
// order, and - by DEFAULT - dates are distinct (CONFIRMED YC 29 Nov 2026:
// "Separate days"). An explicit admin override (allowSameDay, YC same
// message: "that's a default proposal in principle I can reschedule it to
// same day") may place two sessions on one date; ordering still holds
// (AM before PM), so no overlap is possible. Chronological DFS with
// backtracking: finds a valid ordered subset whenever one exists instead
// of reporting a false conflict from a greedy first-X pick.
export function searchAssignment(
  lessons: LessonForSearch[],
  pool: SlotChoice[],
  observerMarks: Map<number, Set<string>>,
  opts: { allowSameDay?: boolean } = {}
): LessonSlotAssignment[] | null {
  const key = (s: SlotChoice) => `${s.date}#${s.slot}`;
  const result: LessonSlotAssignment[] = [];
  const usedDates = new Set<string>();

  function slotOrder(s: SlotChoice): string {
    return `${s.date} ${s.slot === "AM" ? "0" : "1"}`;
  }

  function feasible(lesson: LessonForSearch, s: SlotChoice): boolean {
    return lesson.requiredObserverIds.every((id) => observerMarks.get(id)?.has(key(s)));
  }

  function dfs(lessonIdx: number, minOrder: string): boolean {
    if (lessonIdx === lessons.length) return true;
    const lesson = lessons[lessonIdx];
    for (const s of pool) {
      if (!opts.allowSameDay && usedDates.has(s.date)) continue;
      if (slotOrder(s) <= minOrder) continue;
      if (!feasible(lesson, s)) continue;
      usedDates.add(s.date);
      result.push({ lessonId: lesson.id, date: s.date, slot: s.slot });
      if (dfs(lessonIdx + 1, slotOrder(s))) return true;
      result.pop();
      usedDates.delete(s.date);
    }
    return false;
  }

  return dfs(0, "") ? result : null;
}

// Common pool: (date, slot) marks shared by EVERY compulsory membership
// (students + instructor) at the round's current revision.
export async function computeCommonPool(cohortId: number, phase: CoursePhase): Promise<SlotChoice[]> {
  const round = await getOrCreateRound(cohortId, phase);
  const compulsory = await prisma.courseMembership.findMany({
    where: { cohortId, role: { in: ["STUDENT", "INSTRUCTOR"] } },
    select: { id: true },
  });
  if (compulsory.length === 0) return [];

  const marks = await prisma.phaseAvailability.findMany({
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
  const common = [...first].filter((k) => compulsory.every((c) => byMembership.get(c.id)?.has(k)));
  return common
    .map((k) => {
      const [date, slot] = k.split("#");
      return { date, slot: slot as AvailabilitySlot };
    })
    .sort((a, b) => (a.date + (a.slot === "AM" ? "0" : "1")).localeCompare(b.date + (b.slot === "AM" ? "0" : "1")));
}

// Full assignment for a phase: common pool intersected with per-lesson
// required-observer availability. Returns null when no complete ordered
// assignment exists (real conflict, after exhaustive search).
export async function computePhaseAssignment(
  cohortId: number,
  phase: CoursePhase,
  opts: { allowSameDay?: boolean } = {}
): Promise<LessonSlotAssignment[] | null> {
  const round = await getOrCreateRound(cohortId, phase);
  const pool = await computeCommonPool(cohortId, phase);

  const lessons = await prisma.courseLesson.findMany({
    where: { cohortId, phase },
    include: { requiredAttendees: { select: { membershipId: true } } },
    orderBy: { position: "asc" },
  });

  const observerIds = [...new Set(lessons.flatMap((l) => l.requiredAttendees.map((r) => r.membershipId)))];
  const observerRows = observerIds.length
    ? await prisma.phaseAvailability.findMany({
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

  return searchAssignment(
    lessons.map((l) => ({
      id: l.id,
      position: l.position,
      requiredObserverIds: l.requiredAttendees.map((r) => r.membershipId),
    })),
    pool,
    observerMarks,
    opts
  );
}
