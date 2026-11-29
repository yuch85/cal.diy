import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireMembership } from "../lib/auth";
import type { TListForLessonInputSchema } from "./listForLesson.schema";

type ListForLessonOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TListForLessonInputSchema;
};

// Instructors see everyone's current-revision marks. Students and observers
// see the offered dates (instructor marks) plus their own marks - never
// other participants' availability.
export const listForLessonHandler = async ({ ctx, input }: ListForLessonOptions) => {
  const lesson = await prisma.courseLesson.findUnique({ where: { id: input.lessonId } });
  if (!lesson) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Lesson not found" });
  }
  const membership = await requireMembership(lesson.cohortId, ctx.user.id);

  const schedule = await prisma.lessonSchedule.findUnique({ where: { lessonId: input.lessonId } });
  const revision = schedule?.revision ?? 1;

  const where =
    membership.role === "INSTRUCTOR"
      ? { lessonId: input.lessonId, revision }
      : {
          lessonId: input.lessonId,
          revision,
          OR: [{ membershipId: membership.id }, { membership: { role: "INSTRUCTOR" as const } }],
        };

  const rows = await prisma.lessonAvailability.findMany({
    where,
    include: { membership: { select: { id: true, displayName: true, role: true } } },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });

  return {
    revision,
    state: schedule?.state ?? "COLLECTING",
    lockedDate: schedule?.lockedDate ?? null,
    lockedStartTime: schedule?.lockedStartTime ?? null,
    lockedEndTime: schedule?.lockedEndTime ?? null,
    availabilities: rows,
  };
};
