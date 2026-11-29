import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { resolveParticipantLink } from "./lib";
import type { TParticipantRespondToProposalInputSchema } from "./schemas";

// Account-less participants answer custom-time proposals through their
// bearer link. The proposal must belong to the participant's own cohort;
// anything else is NOT_FOUND (no cross-cohort leak).
export const participantRespondToProposalHandler = async ({
  input,
}: {
  input: TParticipantRespondToProposalInputSchema;
}) => {
  const link = await resolveParticipantLink(input.token);
  const proposal = await prisma.phaseTimeProposal.findUnique({ where: { id: input.proposalId } });
  if (!proposal || proposal.cohortId !== link.membership.cohortId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Proposal not found" });
  }
  if (proposal.state !== "PROPOSED") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This proposal is no longer open" });
  }
  return prisma.phaseTimeProposalResponse.upsert({
    where: { proposalId_membershipId: { proposalId: input.proposalId, membershipId: link.membershipId } },
    create: { proposalId: input.proposalId, membershipId: link.membershipId, available: input.available },
    update: { available: input.available },
  });
};
