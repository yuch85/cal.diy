import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TUpdateLessonInputSchema } from "./updateLesson.schema";

type Options = { ctx: { user: NonNullable<TrpcSessionUser> }; input: TUpdateLessonInputSchema };

export type EditGuard = { ok: true } | { ok: false; code: "BAD_REQUEST" | "CONFLICT"; message: string };

/**
 * Which edits are safe for an item in a given state (null = no assignment).
 * - unscheduled or cancelled: any edit.
 * - scheduled: refused; the item must be re-proposed so no stale interval or title stays confirmed.
 *   (Title changes on a scheduled item also need a calendar-file revision; not built, so refused.)
 * - held (already delivered): refused until a history policy is decided by YC.
 */
export function guardLessonEdit(
  status: "SCHEDULED" | "HELD" | "CANCELLED" | null,
  change: { title?: string; length?: number },
  current: { title: string; length: number }
): EditGuard {
  const titleChanges = change.title !== undefined && change.title !== current.title;
  const lengthChanges = change.length !== undefined && change.length !== current.length;
  if (!titleChanges && !lengthChanges) return { ok: true };
  if (status === "HELD") {
    return { ok: false, code: "BAD_REQUEST", message: "This session has already been delivered; editing it is not allowed yet" };
  }
  if (status === "SCHEDULED") {
    return {
      ok: false,
      code: "CONFLICT",
      message: "This session is scheduled. Cancel its date and re-propose, then edit; confirmed sessions are not changed silently",
    };
  }
  return { ok: true };
}

export const updateLessonHandler = async ({ ctx, input }: Options) => {
  const lesson = await prisma.courseLesson.findUnique({
    where: { id: input.lessonId },
    select: { id: true, cohortId: true, title: true, length: true, assignment: { select: { status: true } } },
  });
  if (!lesson) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  await requireInstructor(lesson.cohortId, ctx.user.id);
  const guard = guardLessonEdit(lesson.assignment?.status ?? null, input, lesson);
  if (!guard.ok) throw new TRPCError({ code: guard.code, message: guard.message });
  // Race guard: only update while the item is still unscheduled/cancelled.
  const res = await prisma.courseLesson.updateMany({
    where: { id: lesson.id, OR: [{ assignment: { is: null } }, { assignment: { is: { status: "CANCELLED" } } }] },
    data: { title: input.title ?? lesson.title, length: input.length ?? lesson.length },
  });
  if (res.count === 0) {
    throw new TRPCError({ code: "CONFLICT", message: "The item changed state while editing; reload and try again" });
  }
  return { id: lesson.id };
};
