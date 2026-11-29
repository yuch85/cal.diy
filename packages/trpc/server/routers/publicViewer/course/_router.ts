import publicProcedure from "../../../procedures/publicProcedure";
import { router } from "../../../trpc";

import {
  ZParticipantRespondToProposalInputSchema,
  ZParticipantSetAvailabilityInputSchema,
  ZParticipantConfirmEmailInputSchema,
  ZParticipantSetEmailInputSchema,
  ZParticipantTokenInputSchema,
} from "./schemas";

// Unauthenticated participant surface for course scheduling. Auth is the
// participant-link bearer token; every procedure resolves it to the
// durable CourseMembership and shares the viewer router's handlers, so
// permission and isolation rules are identical on both entries.
//
// Exported as a bare procedure record as well as a router: the course
// endpoint router (courseEndpoint) merges these same procedures with the
// authed viewer course router, so both surfaces share one definition.
export const coursePublicProcedures = {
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

  setEmail: publicProcedure.input(ZParticipantSetEmailInputSchema).mutation(async ({ input }) => {
    const { participantSetEmailHandler } = await import("./setEmail.handler");
    return participantSetEmailHandler({ input });
  }),

  confirmEmail: publicProcedure.input(ZParticipantConfirmEmailInputSchema).mutation(async ({ input }) => {
    const { participantConfirmEmailHandler } = await import("./confirmEmail.handler");
    return participantConfirmEmailHandler({ input });
  }),
};

export const coursePublicRouter = router(coursePublicProcedures);
