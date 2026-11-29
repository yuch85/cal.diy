import { TRPCError } from "@trpc/server";

import { getOrCreateRound, requirePhaseOpen } from "../../viewer/course/lib/auth";
import { setPhaseAvailabilityForMembership } from "../../viewer/course/lib/setPhaseAvailabilityForMembership";

import { resolveParticipantLink } from "./lib";
import type { TParticipantSetAvailabilityInputSchema } from "./schemas";

// Account-less participants submit phase-wide availability through their
// bearer link. Same gates as the session flow: phase must be open,
// replace-all at the current round revision.
export const participantSetAvailabilityHandler = async ({
  input,
}: {
  input: TParticipantSetAvailabilityInputSchema;
}) => {
  const link = await resolveParticipantLink(input.token);
  if (!link.membership) {
    // resolveParticipantLink includes the membership; this guards a
    // dangling reference, never a normal path.
    throw new TRPCError({ code: "UNAUTHORIZED", message: "This link is invalid or has expired" });
  }
  await requirePhaseOpen(link.membership.cohortId, input.phase);
  const round = await getOrCreateRound(link.membership.cohortId, input.phase);

  return setPhaseAvailabilityForMembership({
    cohortId: link.membership.cohortId,
    phase: input.phase,
    membershipId: link.membershipId,
    revision: round.revision,
    marks: input.marks,
  });
};
