import { getDashboardForMembership } from "../../viewer/course/lib/getDashboardForMembership";

import { resolveParticipantLink } from "./lib";
import type { TParticipantTokenInputSchema } from "./schemas";

// Participant-link dashboard entry (YC, 29 Nov 2026: the personal link is
// the dashboard - no Cal account required). Shares the session flow's
// handler so both entries return identical data and isolation rules.
export const participantDashboardHandler = async ({ input }: { input: TParticipantTokenInputSchema }) => {
  const link = await resolveParticipantLink(input.token);
  return getDashboardForMembership(link.membership.cohortId, link.membershipId);
};
