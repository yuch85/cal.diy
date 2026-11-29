import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { getOrCreateSchedule, requirePhaseOpen } from "../../viewer/course/lib/auth";
import { setAvailabilityForMembership } from "../../viewer/course/lib/setAvailabilityForMembership";

import { resolveParticipantLink } from "./lib";
import type { TParticipantSetAvailabilityInputSchema } from "./schemas";

// Account-less participants submit availability through their bearer link.
// Same gates as the session flow: phase must be open, replace-all at the
// current schedule revision, and the lesson must belong to the
// participant's own cohort (a link never reaches another cohort's data).
export const participantSetAvailabilityHandler = async ({
  input,
}: {
  input: TParticipantSetAvailabilityInputSchema;
}) => {
  const link = await resolveParticipantLink(input.token);
  const lesson = await prisma.courseLesson.findUnique({ where: { id: input.lessonId } });
  if (!lesson || lesson.cohortId !== link.membership.cohortId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Lesson not found" });
  }
  await requirePhaseOpen(lesson.cohortId, lesson.phase);
  const schedule = await getOrCreateSchedule(input.lessonId);

  return setAvailabilityForMembership({
    lessonId: input.lessonId,
    membershipId: link.membershipId,
    revision: schedule.revision,
    windows: input.windows,
  });
};
