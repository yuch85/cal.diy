import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { resolveParticipantLink } from "./lib";
import type { TParticipantConfirmEmailInputSchema } from "./schemas";

// The participant confirms the email saved on their membership, on
// their own portal. This is the confirmation record the dispatch gate
// can rely on: the person holding the personal link saw the exact
// address and said it is theirs. It is NOT proof of inbox ownership -
// only that the link holder acknowledged this address.
//
// The write is a compare-and-set on the address the participant saw:
// if a concurrent setEmail changed the saved address after the page
// loaded, the conditional update matches nothing and the confirmation
// cannot land on an address the participant never saw. Confirming with
// no email saved is an error, and re-confirming is idempotent (the
// original timestamp is kept, never restamped).
export const participantConfirmEmailHandler = async ({
  input,
}: {
  input: TParticipantConfirmEmailInputSchema;
}) => {
  const link = await resolveParticipantLink(input.token);
  const email = input.email.toLowerCase();

  const stamped = await prisma.courseMembership.updateMany({
    where: { id: link.membershipId, email, emailConfirmedAt: null },
    data: { emailConfirmedAt: new Date() },
  });
  if (stamped.count === 1) {
    return { email, emailConfirmed: true };
  }

  // Nothing matched: classify for an honest answer. This re-read only
  // picks the message; the atomic write above already decided the
  // outcome.
  const current = await prisma.courseMembership.findUnique({
    where: { id: link.membershipId },
    select: { email: true, emailConfirmedAt: true },
  });
  if (current?.email === email && current.emailConfirmedAt !== null) {
    return { email, emailConfirmed: true };
  }
  if (!current?.email) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Save an email address first" });
  }
  throw new TRPCError({
    code: "CONFLICT",
    message: "The saved address changed - check the new address and confirm it again",
  });
};
