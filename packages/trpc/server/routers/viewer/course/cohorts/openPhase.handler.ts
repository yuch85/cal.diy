import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TOpenPhaseInputSchema } from "./openPhase.schema";

type OpenPhaseOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TOpenPhaseInputSchema;
};

// Releases every session of one phase for availability collection as a
// single batch. Availability collection is not booking: lessons still lock
// and reschedule individually afterwards. Opening is idempotent - a second
// open of the same phase returns the existing record unchanged, so agents
// and UI retries are safe. The openedBy relation is Restrict: deleting a
// user who opened a phase is blocked at the database until cohorts are
// archived or reassigned, same policy as lesson instructors.
export const openPhaseHandler = async ({ ctx, input }: OpenPhaseOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  return prisma.coursePhaseOpening.upsert({
    where: { cohortId_phase: { cohortId: input.cohortId, phase: input.phase } },
    create: { cohortId: input.cohortId, phase: input.phase, openedById: ctx.user.id },
    update: {},
  });
};
