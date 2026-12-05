import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TSetMeetingUrlsInputSchema } from "./setMeetingUrls.schema";

type Ctx = { ctx: { user: NonNullable<TrpcSessionUser> } };

// Sets or clears the meeting link on an explicit selection of lessons.
// All selected lessons must belong to the cohort the caller instructs,
// or nothing is written. Unselected lessons are never touched. The
// console calls this procedure; the agent entry is a separate stacked
// change that mounts the same router, so it does not exist on this
// branch.
export const setMeetingUrlsHandler = async ({ ctx, input }: Ctx & { input: TSetMeetingUrlsInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const ids = Array.from(new Set(input.lessonIds));
  const found = await prisma.courseLesson.findMany({
    where: { id: { in: ids }, cohortId: input.cohortId },
    select: { id: true },
  });
  if (found.length !== ids.length) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Some selected sessions were not found in this cohort" });
  }
  const res = await prisma.courseLesson.updateMany({
    where: { id: { in: ids }, cohortId: input.cohortId },
    data: { meetingUrl: input.meetingUrl },
  });
  return { updated: res.count, lessonIds: ids, meetingUrl: input.meetingUrl };
};
