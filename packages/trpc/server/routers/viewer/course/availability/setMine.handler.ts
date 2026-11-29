import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { getOrCreateRound, requireMembership, requirePhaseOpen } from "../lib/auth";
import { setPhaseAvailabilityForMembership } from "../lib/setPhaseAvailabilityForMembership";
import type { TSetMineInputSchema } from "./setMine.schema";

type SetMineOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TSetMineInputSchema;
};

// Session-authed availability entry for account-linked memberships (the
// instructor, and any participant who has a Cal account). Account-less
// participants use the participant-link flow, which shares
// setPhaseAvailabilityForMembership.
export const setMineHandler = async ({ ctx, input }: SetMineOptions) => {
  const cohort = await prisma.courseCohort.findUnique({ where: { id: input.cohortId } });
  if (!cohort) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cohort not found" });
  }
  const membership = await requireMembership(input.cohortId, ctx.user.id);
  await requirePhaseOpen(input.cohortId, input.phase);
  const round = await getOrCreateRound(input.cohortId, input.phase);

  return setPhaseAvailabilityForMembership({
    cohortId: input.cohortId,
    phase: input.phase,
    membershipId: membership.id,
    revision: round.revision,
    marks: input.marks,
  });
};
