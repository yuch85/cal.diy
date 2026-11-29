import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZListForPhaseInputSchema } from "./listForPhase.schema";
import { ZSetMineInputSchema } from "./setMine.schema";

export const availabilityRouter = router({
  setMine: authedProcedure.input(ZSetMineInputSchema).mutation(async ({ ctx, input }) => {
    const { setMineHandler } = await import("./setMine.handler");
    return setMineHandler({ ctx, input });
  }),

  listForPhase: authedProcedure.input(ZListForPhaseInputSchema).query(async ({ ctx, input }) => {
    const { listForPhaseHandler } = await import("./listForPhase.handler");
    return listForPhaseHandler({ ctx, input });
  }),
});
