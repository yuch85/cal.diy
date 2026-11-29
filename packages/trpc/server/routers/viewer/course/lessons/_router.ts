import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZCreateLessonInputSchema } from "./createLesson.schema";
import { ZSetRequiredAttendeesInputSchema } from "./setRequiredAttendees.schema";

export const lessonsRouter = router({
  create: authedProcedure.input(ZCreateLessonInputSchema).mutation(async ({ ctx, input }) => {
    const { createLessonHandler } = await import("./createLesson.handler");
    return createLessonHandler({ ctx, input });
  }),

  setRequiredAttendees: authedProcedure
    .input(ZSetRequiredAttendeesInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { setRequiredAttendeesHandler } = await import("./setRequiredAttendees.handler");
      return setRequiredAttendeesHandler({ ctx, input });
    }),
});
