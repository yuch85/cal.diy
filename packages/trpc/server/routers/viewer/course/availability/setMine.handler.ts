import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireMembership } from "../lib/auth";
import { setAvailabilityForMembership } from "../lib/setPhaseAvailabilityForMembership";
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
// setAvailabilityForMembership.
export const setMineHandler = async ({ ctx, input }: SetMineOptions) => {
  const cohort = await prisma.courseCohort.findUnique({ where: { id: input.cohortId } });
  if (!cohort) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cohort not found" });
  }
  const membership = await requireMembership(input.cohortId, ctx.user.id);
  return setAvailabilityForMembership({
    cohortId: input.cohortId,
    membershipId: membership.id,
    ...(input.phase && input.marks ? { phase: input.phase, marks: input.marks } : { changes: input.changes }),
  });
};
