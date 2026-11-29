import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { computeCommonPool, computePhaseAssignment } from "../lib/assignSlots";
import { getOrCreateRound, requireInstructor } from "../lib/auth";
import { dateToDbDate } from "../lib/setPhaseAvailabilityForMembership";
import type { TConfirmScheduleInputSchema, TProposeScheduleInputSchema } from "./rounds.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

const SLOT_START = { AM: "10:00", PM: "15:00" } as const;
const SLOT_END = { AM: "11:30", PM: "16:30" } as const;

function toDbTime(time: string): Date {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.UTC(1970, 0, 1, h, m));
}

// The app's default proposal: X common slots on separate days, in
// teaching order, satisfying required-observer constraints. The admin
// reviews this before anything is confirmed.
export const proposeScheduleHandler = async ({ ctx, input }: Ctx & { input: TProposeScheduleInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const assignment = await computePhaseAssignment(input.cohortId, input.phase);
  const round = await getOrCreateRound(input.cohortId, input.phase);
  if (!assignment) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "No complete assignment: not enough common dates for every session at the current responses",
    });
  }
  await prisma.phaseSchedulingRound.update({
    where: { id: round.id },
    data: { state: "COMMON_FOUND" },
  });
  return { revision: round.revision, proposal: assignment };
};

// Admin confirmation writes the assignments. Default: confirm the
// solver's separate-days proposal. Override: an explicit slot list,
// validated against the common pool, per-lesson required observers,
// chronological teaching order; two sessions on one date require
// allowSameDay: true (explicit, never inferred).
export const confirmScheduleHandler = async ({ ctx, input }: Ctx & { input: TConfirmScheduleInputSchema }) => {
  const instructor = await requireInstructor(input.cohortId, ctx.user.id);
  const round = await getOrCreateRound(input.cohortId, input.phase);

  let assignment;
  if (input.slots) {
    const lessons = await prisma.courseLesson.findMany({
      where: { cohortId: input.cohortId, phase: input.phase },
      include: { requiredAttendees: { select: { membershipId: true } } },
      orderBy: { position: "asc" },
    });
    const lessonIds = new Set(lessons.map((l) => l.id));
    if (
      input.slots.length !== lessons.length ||
      !input.slots.every((s) => lessonIds.has(s.lessonId)) ||
      new Set(input.slots.map((s) => s.lessonId)).size !== lessons.length
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Override slots must cover every lesson of the phase exactly once",
      });
    }
    const pool = await computeCommonPool(input.cohortId, input.phase);
    const poolKeys = new Set(pool.map((s) => `${s.date}#${s.slot}`));
    const observerIds = [...new Set(lessons.flatMap((l) => l.requiredAttendees.map((r) => r.membershipId)))];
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
    // Validate through the same search rules: order, pool membership,
    // observer feasibility, distinct days unless allowSameDay.
    const byPosition = lessons.map((l) => {
      const slot = input.slots!.find((s) => s.lessonId === l.id)!;
      return { lesson: l, slot };
    });
    const dates = new Set<string>();
    let prevOrder = "";
    for (const { lesson, slot } of byPosition) {
      const orderKey = `${slot.date} ${slot.slot === "AM" ? "0" : "1"}`;
      if (orderKey <= prevOrder) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Slots must follow chronological teaching order" });
      }
      prevOrder = orderKey;
      if (!poolKeys.has(`${slot.date}#${slot.slot}`)) {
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
    }
    assignment = input.slots;
  } else {
    assignment = await computePhaseAssignment(input.cohortId, input.phase);
    if (!assignment) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "No complete assignment: not enough common dates for every session at the current responses",
      });
    }
  }

  await prisma.$transaction(async (tx) => {
    // Replace the phase's assignments atomically; the old confirmed set
    // survives until this transaction commits (living course calendar).
    await tx.lessonAssignment.deleteMany({ where: { lesson: { cohortId: input.cohortId, phase: input.phase } } });
    for (const a of assignment) {
      await tx.lessonAssignment.create({
        data: {
          lessonId: a.lessonId,
          date: dateToDbDate(a.date),
          startTime: toDbTime(SLOT_START[a.slot]),
          endTime: toDbTime(SLOT_END[a.slot]),
          assignedById: instructor.userId ?? ctx.user.id,
        },
      });
    }
    await tx.phaseSchedulingRound.update({
      where: { id: round.id },
      data: { state: "CONFIRMED" },
    });
  });

  return { revision: round.revision, state: "CONFIRMED" as const, assignment };
};
