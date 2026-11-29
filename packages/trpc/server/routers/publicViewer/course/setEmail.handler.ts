import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { resolveParticipantLink } from "./lib";
import type { TParticipantSetEmailInputSchema } from "./schemas";

// Participant self-service email entry through the personal link (YC,
// 29 Nov 2026: "each participant [enters] their own email through their
// personal link"). No verification email is sent - sending anything
// waits on the wording/trigger approval. Saving a new address clears
// its confirmation; the participant then confirms the saved address on
// the same portal, which is the only confirmation flow that exists.
export const participantSetEmailHandler = async ({ input }: { input: TParticipantSetEmailInputSchema }) => {
  const link = await resolveParticipantLink(input.token);
  const email = input.email.toLowerCase();
  const clash = await prisma.courseMembership.findFirst({
    where: {
      cohortId: link.membership.cohortId,
      email,
      role: link.membership.role,
      NOT: { id: link.membershipId },
    },
  });
  if (clash) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "This address cannot be used here. Check it with your instructor.",
    });
  }
  const changed = email !== link.membership.email;
  const updated = await prisma.courseMembership.update({
    where: { id: link.membershipId },
    data: { email, ...(changed ? { emailConfirmedAt: null } : {}) },
  });
  return {
    email: updated.email,
    emailConfirmed: updated.emailConfirmedAt !== null,
  };
};
