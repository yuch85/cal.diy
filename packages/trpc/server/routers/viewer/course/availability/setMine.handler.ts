import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { getOrCreateSchedule, requireMembership, requirePhaseOpen } from "../lib/auth";
import { setAvailabilityForMembership } from "../lib/setAvailabilityForMembership";
import type { TSetMineInputSchema } from "./setMine.schema";

type SetMineOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TSetMineInputSchema;
};

// Session-authed availability entry for account-linked memberships (the
// instructor, and any participant who has a Cal account). Account-less
// participants use the participant-link flow, which shares
// setAvailabilityForMembership.
export const setMineHandler = async ({ ctx, input }: SetMineOptions) => {
  const lesson = await prisma.courseLesson.findUnique({ where: { id: input.lessonId } });
  if (!lesson) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Lesson not found" });
  }
  const membership = await requireMembership(lesson.cohortId, ctx.user.id);
  await requirePhaseOpen(lesson.cohortId, lesson.phase);
  const schedule = await getOrCreateSchedule(input.lessonId);

  return setAvailabilityForMembership({
    lessonId: input.lessonId,
    membershipId: membership.id,
    revision: schedule.revision,
    windows: input.windows,
  });
};
