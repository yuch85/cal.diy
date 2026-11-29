import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import type { LessonSlotAssignment } from "../lib/assignSlots";
import {
  assignmentOrderKey,
  computeCommonPool,
  computePhaseAssignment,
  hashProposal,
  SLOT_MINUTES,
} from "../lib/assignSlots";
import { getOrCreateRound, requireInstructor } from "../lib/auth";
import { dateToDbDate } from "../lib/setPhaseAvailabilityForMembership";
import type { TConfirmScheduleInputSchema, TProposeScheduleInputSchema } from "./rounds.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

function minToDbTime(min: number): Date {
  return new Date(Date.UTC(1970, 0, 1, Math.floor(min / 60), min % 60));
}

// Today's date in the cohort's timezone (YYYY-MM-DD). Assignments dated
// before today are held sessions: history, never re-flowed.
async function todayInCohort(cohortId: number): Promise<string> {
  const cohort = await prisma.courseCohort.findUnique({ where: { id: cohortId }, select: { timezone: true } });
  const tz = cohort?.timezone ?? "Asia/Singapore";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

// Split a phase's lessons into held (assigned date already past - history
// that survives any re-flow) and remaining.
async function splitHeldLessons(cohortId: number, phase: "BASIC" | "ADVANCED") {
  const today = await todayInCohort(cohortId);
  const lessons = await prisma.courseLesson.findMany({
    where: { cohortId, phase },
    include: { assignment: true, requiredAttendees: { select: { membershipId: true } } },
    orderBy: { position: "asc" },
  });
  const held = lessons.filter(
    (l) => l.assignment && l.assignment.date.toISOString().slice(0, 10) < today
  );
  const remaining = lessons.filter(
    (l) => !l.assignment || l.assignment.date.toISOString().slice(0, 10) >= today
  );
  const lastHeldOrder = held.length
    ? held
        .map((l) => assignmentOrderKey(l.assignment!.date, l.assignment!.startTime))
        .sort()
        .at(-1)!
    : "";
  return { lessons, held, remaining, lastHeldOrder };
}

// The app's default proposal: X common slots on separate days, in
// teaching order, satisfying required-observer constraints. The admin
// reviews this before anything is confirmed.
export const proposeScheduleHandler = async ({ ctx, input }: Ctx & { input: TProposeScheduleInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const { remaining, lastHeldOrder } = await splitHeldLessons(input.cohortId, input.phase);
  const assignment = await computePhaseAssignment(input.cohortId, input.phase, {
    lessonsToAssign: remaining.map((l) => l.id),
    minOrder: lastHeldOrder,
  });
  const round = await getOrCreateRound(input.cohortId, input.phase);
  if (!assignment) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "No complete assignment: not enough common dates for every remaining session at the current responses",
    });
  }
  // Legal transitions only: COLLECTING -> COMMON_FOUND (re-proposing an
  // already-COMMON_FOUND round is a no-op refresh). A CONFIRMED round
  // must go through a reschedule request first; a CANCELLED round is
  // terminal.
  if (round.state === "CONFIRMED" || round.state === "CANCELLED") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot propose while the round is ${round.state}`,
    });
  }
  // Compare-and-swap on (id, revision): a concurrent reschedule or
  // confirm between the solver read and this write aborts the proposal
  // instead of clobbering it.
  const cas = await prisma.phaseSchedulingRound.updateMany({
    where: { id: round.id, revision: round.revision, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
    data: { state: "COMMON_FOUND" },
  });
  if (cas.count === 0) {
    throw new TRPCError({ code: "CONFLICT", message: "The round changed while proposing; retry" });
  }
  return { revision: round.revision, proposal: assignment, proposalHash: hashProposal(assignment) };
};

// Admin confirmation writes the assignments. Default: confirm the
// solver's separate-days proposal. Override: an explicit slot list for
// the REMAINING lessons (held sessions are never touched), validated
// against the common pool, per-lesson required observers, chronological
// teaching order after the last held session; two sessions on one date
// require allowSameDay: true (explicit, never inferred - YC 29 Nov 2026).
export const confirmScheduleHandler = async ({ ctx, input }: Ctx & { input: TConfirmScheduleInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const round = await getOrCreateRound(input.cohortId, input.phase);
  const { remaining, lastHeldOrder } = await splitHeldLessons(input.cohortId, input.phase);

  let assignment: LessonSlotAssignment[];
  if (input.slots) {
    const remainingIds = new Set(remaining.map((l) => l.id));
    if (
      input.slots.length !== remaining.length ||
      !input.slots.every((s) => remainingIds.has(s.lessonId)) ||
      new Set(input.slots.map((s) => s.lessonId)).size !== remaining.length
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Override slots must cover every remaining lesson of the phase exactly once (held sessions are excluded)",
      });
    }
    const pool = await computeCommonPool(input.cohortId, input.phase);
    const poolKeys = new Set(pool.map((e) => `${e.date}#${e.slot ?? "custom"}#${e.proposalId ?? ""}`));
    const observerIds = [...new Set(remaining.flatMap((l) => l.requiredAttendees.map((r) => r.membershipId)))];
    const observerRows = observerIds.length
      ? await prisma.phaseAvailability.findMany({
          where: {
            cohortId: input.cohortId,
            phase: input.phase,
            revision: round.revision,
            membershipId: { in: observerIds },
          },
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

    const byPosition = remaining.map((l) => ({ lesson: l, slot: input.slots!.find((s) => s.lessonId === l.id)! }));
    const dates = new Set<string>();
    let prevOrder = lastHeldOrder;
    assignment = [];
    for (const { lesson, slot } of byPosition) {
      const minutes = SLOT_MINUTES[slot.slot];
      const orderKey = `${slot.date} ${String(minutes.startMin).padStart(4, "0")}`;
      if (orderKey <= prevOrder) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Slots must follow chronological teaching order after the last held session",
        });
      }
      prevOrder = orderKey;
      if (!pool.has(`${slot.date}#${slot.slot}#`) && !poolKeys.has(`${slot.date}#${slot.slot}#`)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Lesson ${lesson.position} (${lesson.title}): ${slot.date} ${slot.slot} is not a common slot for all compulsory attendees`,
        });
      }
      if (!input.allowSameDay && dates.has(slot.date)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Two sessions on one date require allowSameDay: true (explicit admin override)",
        });
      }
      dates.add(slot.date);
      const feasible = lesson.requiredAttendees.every((r) =>
        observerMarks.get(r.membershipId)?.has(`${slot.date}#${slot.slot}`)
      );
      if (!feasible) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Lesson ${lesson.position} (${lesson.title}): a required observer is not available at ${slot.date} ${slot.slot}`,
        });
      }
      assignment.push({ lessonId: lesson.id, date: slot.date, slot: slot.slot, ...minutes });
    }
  } else {
    if (!input.proposalHash) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Confirming the computed proposal requires its proposalHash from proposeSchedule",
      });
    }
    const computed = await computePhaseAssignment(input.cohortId, input.phase, {
      lessonsToAssign: remaining.map((l) => l.id),
      minOrder: lastHeldOrder,
    });
    if (!computed) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "No complete assignment: not enough common dates for every remaining session at the current responses",
      });
    }
    if (hashProposal(computed) !== input.proposalHash) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The proposed set changed since you reviewed it (responses were updated); propose again and review the new set",
      });
    }
    assignment = computed;
  }

  // Serializable: validation reads and the write see one consistent
  // snapshot; the CAS on (id, revision) aborts if a reschedule or another
  // confirm landed between validation and commit instead of clobbering
  // the newer round state.
  await prisma.$transaction(
    async (tx) => {
      // Replace only the REMAINING lessons' assignments atomically; held
      // sessions are history and survive the re-flow, and the old
      // confirmed set survives until this transaction commits.
      await tx.lessonAssignment.deleteMany({ where: { lessonId: { in: remaining.map((l) => l.id) } } });
      for (const a of assignment) {
        await tx.lessonAssignment.create({
          data: {
            lessonId: a.lessonId,
            date: dateToDbDate(a.date),
            startTime: minToDbTime(a.startMin),
            endTime: minToDbTime(a.endMin),
            assignedById: ctx.user.id,
          },
        });
      }
      const cas = await tx.phaseSchedulingRound.updateMany({
        where: { id: round.id, revision: round.revision, state: { not: "CANCELLED" } },
        data: { state: "CONFIRMED" },
      });
      if (cas.count === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "The round changed while confirming (a reschedule or another confirmation landed); review and retry",
        });
      }
    },
    { isolationLevel: "Serializable" }
  );

  return { revision: round.revision, state: "CONFIRMED" as const, assignment };
};
