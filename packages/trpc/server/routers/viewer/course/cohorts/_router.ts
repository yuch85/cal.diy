import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZCreateCohortInputSchema } from "./createCohort.schema";

export const cohortsRouter = router({
  create: authedProcedure.input(ZCreateCohortInputSchema).mutation(async ({ ctx, input }) => {
    const { createCohortHandler } = await import("./createCohort.handler");
    return createCohortHandler({ ctx, input });
  }),

  listMine: authedProcedure.query(async ({ ctx }) => {
    const { listMineCohortsHandler } = await import("./listMine.handler");
    return listMineCohortsHandler({ ctx });
  }),
});
