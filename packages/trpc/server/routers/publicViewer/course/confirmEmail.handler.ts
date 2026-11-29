import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { resolveParticipantLink } from "./lib";
import type { TParticipantTokenInputSchema } from "./schemas";

// The participant confirms the email currently saved on their
// membership, on their own portal. This is the confirmation record the
// dispatch gate can rely on: the person holding the personal link saw
// the exact address and said it is theirs. Confirming with no email
// saved is an error, and re-confirming is idempotent.
export const participantConfirmEmailHandler = async ({ input }: { input: TParticipantTokenInputSchema }) => {
  const link = await resolveParticipantLink(input.token);
  if (!link.membership.email) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Save an email address first" });
  }
  if (link.membership.emailConfirmedAt === null) {
    await prisma.courseMembership.update({
      where: { id: link.membershipId },
      data: { emailConfirmedAt: new Date() },
    });
  }
  return { email: link.membership.email, emailConfirmed: true };
};
