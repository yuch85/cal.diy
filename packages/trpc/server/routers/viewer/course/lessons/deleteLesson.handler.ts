import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TDeleteLessonInputSchema } from "./deleteLesson.schema";

type Options = { ctx: { user: NonNullable<TrpcSessionUser> }; input: TDeleteLessonInputSchema };

export type DeleteGuard = { ok: true } | { ok: false; code: "BAD_REQUEST" | "CONFLICT"; message: string };

/**
 * Which items may be deleted, by assignment state (null = no assignment).
 * - unscheduled: fine; nothing was ever confirmed, no calendar file or
 *   notice referenced it.
 * - cancelled: fine; cancellation already told everyone through the normal
 *   flow, and the row is history the instructor deliberately removes.
 *   Child rows (assignment, attendance choices, required attendees) go by
 *   database cascade; a Booking, when one exists, stays and keeps its own
 *   cancelled state.
 * - scheduled: refused. Cancel the date first so participants see a
 *   cancellation, never a session that silently vanished.
 * - held (already delivered): refused under the recorded history policy
 *   (open decision D2).
 */
export function guardLessonDelete(
  status: "SCHEDULED" | "HELD" | "CANCELLED" | null
): DeleteGuard {
  if (status === "HELD") {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "This session has already been delivered; deleting history is not allowed yet",
    };
  }
  if (status === "SCHEDULED") {
    return {
      ok: false,
      code: "CONFLICT",
      message: "This session is scheduled. Cancel its date first, so everyone sees a cancellation; then delete",
    };
  }
  return { ok: true };
}

export const deleteLessonHandler = async ({ ctx, input }: Options) => {
  const lesson = await prisma.courseLesson.findUnique({
    where: { id: input.lessonId },
    select: { id: true, cohortId: true, phase: true, assignment: { select: { status: true } } },
  });
  if (!lesson) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  try {
    await requireInstructor(lesson.cohortId, ctx.user.id);
  } catch {
    // No existence probe: a non-instructor gets the same NOT_FOUND as a
    // missing item, never a FORBIDDEN that confirms the id exists.
    throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  }
  const guard = guardLessonDelete(lesson.assignment?.status ?? null);
  if (!guard.ok) throw new TRPCError({ code: guard.code, message: guard.message });
  // Race guard + gap-free labels, atomically: only delete while the item
  // is still unscheduled/cancelled, then renumber the phase's positions to
  // the remaining order so the "<Phase> N." labels never go stale. The
  // renumber touches only the teaching index; a confirmed session keeps
  // its date, time and link (its label shifting down after an earlier item
  // is deleted is the instructor's visible choice). Two-phase write because
  // (cohortId, phase, position) is unique: negative temporaries, then
  // finals.
  await prisma.$transaction(async (tx) => {
    const res = await tx.courseLesson.deleteMany({
      where: { id: lesson.id, OR: [{ assignment: { is: null } }, { assignment: { is: { status: "CANCELLED" } } }] },
    });
    if (res.count === 0) {
      throw new TRPCError({ code: "CONFLICT", message: "The item changed state while deleting; reload and try again" });
    }
    const remaining = await tx.courseLesson.findMany({
      where: { cohortId: lesson.cohortId, phase: lesson.phase },
      orderBy: [{ sequence: "asc" }, { id: "asc" }],
      select: { id: true, position: true },
    });
    for (const r of remaining) {
      await tx.courseLesson.update({ where: { id: r.id }, data: { position: -r.id } });
    }
    for (let i = 0; i < remaining.length; i++) {
      await tx.courseLesson.update({ where: { id: remaining[i].id }, data: { position: i + 1 } });
    }
  }, { isolationLevel: "Serializable" });
  return { id: lesson.id };
};
