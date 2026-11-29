import { getDashboardForMembership } from "../../viewer/course/lib/getDashboardForMembership";
import { buildIcs } from "../../viewer/course/lib/ics";
import { resolveParticipantLink } from "./lib";

// Participant-link calendar file (YC, 29 Nov 2026 12:22: add sessions to
// one's own calendar by ICS). Same token rules and same data as the
// dashboard: an invalid, revoked or expired link throws the one uniform
// UNAUTHORIZED error. The token is a bearer capability; it is never logged
// or written into the file.
export const participantCalendarIcsHandler = async ({
  input,
  now = new Date(),
}: {
  input: { token: string };
  now?: Date;
}): Promise<string> => {
  const link = await resolveParticipantLink(input.token);
  const d = await getDashboardForMembership(
    link.membership.cohortId,
    link.membershipId
  );
  return buildIcs({
    cohortId: d.cohortId,
    cohortName: d.cohortName,
    timezone: d.timezone,
    lessons: d.scheduled,
    now,
  });
};
