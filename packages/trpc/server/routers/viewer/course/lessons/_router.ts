import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZCreateLessonInputSchema } from "./createLesson.schema";
import { ZDeleteLessonInputSchema } from "./deleteLesson.schema";
import { ZReorderLessonsInputSchema } from "./reorderLessons.schema";
import { ZSetAssignmentStatusInputSchema } from "./setAssignmentStatus.schema";
import { ZSetMeetingUrlsInputSchema } from "./setMeetingUrls.schema";
import { ZSetRequiredAttendeesInputSchema } from "./setRequiredAttendees.schema";
import { ZUpdateLessonInputSchema } from "./updateLesson.schema";

export const lessonsRouter = router({
  create: authedProcedure.input(ZCreateLessonInputSchema).mutation(async ({ ctx, input }) => {
    const { createLessonHandler } = await import("./createLesson.handler");
    return createLessonHandler({ ctx, input });
  }),

  update: authedProcedure.input(ZUpdateLessonInputSchema).mutation(async ({ ctx, input }) => {
    const { updateLessonHandler } = await import("./updateLesson.handler");
    return updateLessonHandler({ ctx, input });
  }),

  setAssignmentStatus: authedProcedure
    .input(ZSetAssignmentStatusInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { setAssignmentStatusHandler } = await import("./setAssignmentStatus.handler");
      return setAssignmentStatusHandler({ ctx, input });
    }),

  setMeetingUrls: authedProcedure.input(ZSetMeetingUrlsInputSchema).mutation(async ({ ctx, input }) => {
    const { setMeetingUrlsHandler } = await import("./setMeetingUrls.handler");
    return setMeetingUrlsHandler({ ctx, input });
  }),

  setRequiredAttendees: authedProcedure
    .input(ZSetRequiredAttendeesInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { setRequiredAttendeesHandler } = await import("./setRequiredAttendees.handler");
      return setRequiredAttendeesHandler({ ctx, input });
    }),

  delete: authedProcedure.input(ZDeleteLessonInputSchema).mutation(async ({ ctx, input }) => {
    const { deleteLessonHandler } = await import("./deleteLesson.handler");
    return deleteLessonHandler({ ctx, input });
  }),

  reorder: authedProcedure.input(ZReorderLessonsInputSchema).mutation(async ({ ctx, input }) => {
    const { reorderLessonsHandler } = await import("./reorderLessons.handler");
    return reorderLessonsHandler({ ctx, input });
  }),
});
