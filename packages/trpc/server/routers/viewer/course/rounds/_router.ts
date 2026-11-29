import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import {
  ZConfirmScheduleInputSchema,
  ZDecideProposalInputSchema,
  ZProposeScheduleInputSchema,
  ZProposeTimeInputSchema,
  ZRequestRescheduleInputSchema,
  ZRespondToProposalInputSchema,
} from "./rounds.schema";

export const roundsRouter = router({
  requestReschedule: authedProcedure
    .input(ZRequestRescheduleInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { requestRescheduleHandler } = await import("./requestReschedule.handler");
      return requestRescheduleHandler({ ctx, input });
    }),

  proposeTime: authedProcedure.input(ZProposeTimeInputSchema).mutation(async ({ ctx, input }) => {
    const { proposeTimeHandler } = await import("./proposals.handler");
    return proposeTimeHandler({ ctx, input });
  }),

  respondToProposal: authedProcedure
    .input(ZRespondToProposalInputSchema)
    .mutation(async ({ ctx, input }) => {
      const { respondToProposalHandler } = await import("./proposals.handler");
      return respondToProposalHandler({ ctx, input });
    }),

  decideProposal: authedProcedure.input(ZDecideProposalInputSchema).mutation(async ({ ctx, input }) => {
    const { decideProposalHandler } = await import("./proposals.handler");
    return decideProposalHandler({ ctx, input });
  }),

  proposeSchedule: authedProcedure.input(ZProposeScheduleInputSchema).mutation(async ({ ctx, input }) => {
    const { proposeScheduleHandler } = await import("./schedule.handler");
    return proposeScheduleHandler({ ctx, input });
  }),

  confirmSchedule: authedProcedure.input(ZConfirmScheduleInputSchema).mutation(async ({ ctx, input }) => {
    const { confirmScheduleHandler } = await import("./schedule.handler");
    return confirmScheduleHandler({ ctx, input });
  }),
});
