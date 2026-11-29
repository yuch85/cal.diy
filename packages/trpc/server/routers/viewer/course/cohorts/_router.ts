import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZAddParticipantsInputSchema } from "./addParticipants.schema";
import { ZCreateCohortInputSchema } from "./createCohort.schema";
import { ZListParticipantsInputSchema } from "./listParticipants.schema";
import { ZMyDashboardInputSchema } from "./myDashboard.schema";
import { ZSetOfferedDatesInputSchema } from "./setOfferedDates.schema";
import { ZOpenPhaseInputSchema } from "./openPhase.schema";
import { ZPreviewNoticesInputSchema } from "./previewNotices.schema";
import { ZUpdateParticipantInputSchema } from "./updateParticipant.schema";

export const cohortsRouter = router({
  create: authedProcedure.input(ZCreateCohortInputSchema).mutation(async ({ ctx, input }) => {
    const { createCohortHandler } = await import("./createCohort.handler");
    return createCohortHandler({ ctx, input });
  }),

  setOfferedDates: authedProcedure
    .input(ZSetOfferedDatesInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { setOfferedDatesHandler } = await import("./setOfferedDates.handler");
      return setOfferedDatesHandler({ ctx, input });
    }),

  myDashboard: authedProcedure.input(ZMyDashboardInputSchema).query(async ({ ctx, input }) => {
    const { myDashboardHandler } = await import("./myDashboard.handler");
    return myDashboardHandler({ ctx, input });
  }),

  addParticipants: authedProcedure.input(ZAddParticipantsInputSchema).mutation(async ({ ctx, input }) => {
    const { addParticipantsHandler } = await import("./addParticipants.handler");
    return addParticipantsHandler({ ctx, input });
  }),

  listParticipants: authedProcedure.input(ZListParticipantsInputSchema).query(async ({ ctx, input }) => {
    const { listParticipantsHandler } = await import("./listParticipants.handler");
    return listParticipantsHandler({ ctx, input });
  }),

  updateParticipant: authedProcedure.input(ZUpdateParticipantInputSchema).mutation(async ({ ctx, input }) => {
    const { updateParticipantHandler } = await import("./updateParticipant.handler");
    return updateParticipantHandler({ ctx, input });
  }),

  openPhase: authedProcedure.input(ZOpenPhaseInputSchema).mutation(async ({ ctx, input }) => {
    const { openPhaseHandler } = await import("./openPhase.handler");
    return openPhaseHandler({ ctx, input });
  }),

  previewNotices: authedProcedure.input(ZPreviewNoticesInputSchema).query(async ({ ctx, input }) => {
    const { previewNoticesHandler } = await import("./previewNotices.handler");
    return previewNoticesHandler({ ctx, input });
  }),

  listMine: authedProcedure.query(async ({ ctx }) => {
    const { listMineCohortsHandler } = await import("./listMine.handler");
    return listMineCohortsHandler({ ctx });
  }),
});
