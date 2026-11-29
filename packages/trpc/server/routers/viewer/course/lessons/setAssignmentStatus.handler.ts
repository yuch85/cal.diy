import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TSetAssignmentStatusInputSchema } from "./setAssignmentStatus.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

// The ONLY way a session becomes history: the instructor explicitly
// marks it HELD (delivered) or CANCELLED. Elapsed time never marks
// anything (review finding, 29 Nov 2026: same-day completed sessions
// and past cancelled/postponed sessions break date-based inference).
// Reversible: setting SCHEDULED again re-includes the lesson in the
// next re-flow.
export const setAssignmentStatusHandler = async ({ ctx, input }: Ctx & { input: TSetAssignmentStatusInputSchema }) => {
  const lesson = await prisma.courseLesson.findUnique({
    where: { id: input.lessonId },
    include: { assignment: true },
  });
  if (!lesson) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Lesson not found" });
  }
  await requireInstructor(lesson.cohortId, ctx.user.id);
  if (!lesson.assignment) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Lesson has no scheduled session yet" });
  }
  return prisma.lessonAssignment.update({
    where: { id: lesson.assignment.id },
    data: { status: input.status },
  });
};
