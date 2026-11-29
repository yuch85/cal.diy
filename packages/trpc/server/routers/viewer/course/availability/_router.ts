import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZListForLessonInputSchema } from "./listForLesson.schema";
import { ZSetMineInputSchema } from "./setMine.schema";

export const availabilityRouter = router({
  setMine: authedProcedure.input(ZSetMineInputSchema).mutation(async ({ ctx, input }) => {
    const { setMineHandler } = await import("./setMine.handler");
    return setMineHandler({ ctx, input });
  }),

  listForLesson: authedProcedure.input(ZListForLessonInputSchema).query(async ({ ctx, input }) => {
    const { listForLessonHandler } = await import("./listForLesson.handler");
    return listForLessonHandler({ ctx, input });
  }),
});
