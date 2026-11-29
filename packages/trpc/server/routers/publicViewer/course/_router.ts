import publicProcedure from "../../../procedures/publicProcedure";
import { router } from "../../../trpc";

import {
  ZParticipantRespondToProposalInputSchema,
  ZParticipantSetAvailabilityInputSchema,
  ZParticipantTokenInputSchema,
} from "./schemas";

// Unauthenticated participant surface for course scheduling. Auth is the
// participant-link bearer token; every procedure resolves it to the
// durable CourseMembership and shares the viewer router's handlers, so
// permission and isolation rules are identical on both entries.
export const coursePublicRouter = router({
  dashboard: publicProcedure.input(ZParticipantTokenInputSchema).query(async ({ input }) => {
    const { participantDashboardHandler } = await import("./dashboard.handler");
    return participantDashboardHandler({ input });
  }),

  setAvailability: publicProcedure
    .input(ZParticipantSetAvailabilityInputSchema)
    .mutation(async ({ input }) => {
      const { participantSetAvailabilityHandler } = await import("./setAvailability.handler");
      return participantSetAvailabilityHandler({ input });
    }),

  respondToProposal: publicProcedure
    .input(ZParticipantRespondToProposalInputSchema)
    .mutation(async ({ input }) => {
      const { participantRespondToProposalHandler } = await import("./respondToProposal.handler");
      return participantRespondToProposalHandler({ input });
    }),
});
