import { TRPCError } from "@trpc/server";

import { requirePhaseOpen } from "../../viewer/course/lib/auth";
import { setAvailabilityForMembership } from "../../viewer/course/lib/setPhaseAvailabilityForMembership";

import { resolveParticipantLink } from "./lib";
import type { TParticipantSetAvailabilityInputSchema } from "./schemas";

// Account-less participants submit a change batch through their bearer
// link. Legacy per-phase full-set inputs remain accepted during transition.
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
  if (input.phase) await requirePhaseOpen(link.membership.cohortId, input.phase);
  return setAvailabilityForMembership({
    cohortId: link.membership.cohortId,
    membershipId: link.membershipId,
    ...(input.phase && input.marks ? { phase: input.phase, marks: input.marks } : { changes: input.changes }),
  });
};
