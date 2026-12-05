import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TSetRequiredAttendeesInputSchema } from "./setRequiredAttendees.schema";

type SetRequiredAttendeesOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TSetRequiredAttendeesInputSchema;
};

// Confirmed policy (YC, 29 Nov 2026): observers never block by default; the
// instructor can mark a specific observer as required for a specific lesson,
// and that observer then blocks that lesson's intersection like a student.
export const setRequiredAttendeesHandler = async ({ ctx, input }: SetRequiredAttendeesOptions) => {
  const lesson = await prisma.courseLesson.findUnique({ where: { id: input.lessonId } });
  if (!lesson) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Lesson not found" });
  }
  await requireInstructor(lesson.cohortId, ctx.user.id);

  const membershipIds = Array.from(new Set(input.membershipIds));
  if (membershipIds.length > 0) {
    const observerMemberships = await prisma.courseMembership.findMany({
      where: { id: { in: membershipIds }, cohortId: lesson.cohortId, role: "OBSERVER" },
      select: { id: true },
    });
    if (observerMemberships.length !== membershipIds.length) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Required attendees must be OBSERVER memberships of this cohort (students and instructors always block)",
      });
    }
  }

  await prisma.$transaction([
    prisma.lessonRequiredAttendee.deleteMany({ where: { lessonId: input.lessonId } }),
    prisma.lessonRequiredAttendee.createMany({
      data: membershipIds.map((membershipId) => ({ lessonId: input.lessonId, membershipId })),
    }),
  ]);

  return { count: membershipIds.length };
};
