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
 * - held (already delivered): refused until YC decides the history
 *   policy (open decision D2, 30 Nov 2026).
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
    select: { id: true, cohortId: true, assignment: { select: { status: true } } },
  });
  if (!lesson) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  await requireInstructor(lesson.cohortId, ctx.user.id);
  const guard = guardLessonDelete(lesson.assignment?.status ?? null);
  if (!guard.ok) throw new TRPCError({ code: guard.code, message: guard.message });
  // Race guard: only delete while the item is still unscheduled/cancelled.
  const res = await prisma.courseLesson.deleteMany({
    where: { id: lesson.id, OR: [{ assignment: { is: null } }, { assignment: { is: { status: "CANCELLED" } } }] },
  });
  if (res.count === 0) {
    throw new TRPCError({ code: "CONFLICT", message: "The item changed state while deleting; reload and try again" });
  }
  return { id: lesson.id };
};
