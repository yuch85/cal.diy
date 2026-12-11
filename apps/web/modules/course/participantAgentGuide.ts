// Plain-text instructions for an agent that was handed a participant's
// personal course link. Static: contains no token, no student data and no
// instructor information, so it can be served for any link without
// confirming that the link is valid.
export function participantAgentGuide(origin: string): string {
  return `# Course availability: instructions for an agent

You were given a personal course link of the form ${origin}/course/join/<token>.
The last path segment of that link is the token. It is the student's private
credential: send it only to ${origin}, only as a Bearer header, never in a URL or
request body, and do not store or repeat it.

## What you can do
Read the student's course dashboard and submit the student's availability as
AM/PM marks. You cannot book lessons, see other students, or use instructor
functions. No account or API key is needed; the link is the authorization.

## Calls
All calls are POST ${origin}/api/course-participant/<operation> with headers
  Authorization: Bearer <token>
  Content-Type: application/json
and a body of the form {"json": <input>}. Results are in result.data.json.
Machine-readable contract (no token inside): ${origin}/course/participant-openapi.json

1. dashboard, input {}. Returns the student's sessions, proposals and a
   "marking" board: marking.eligibleDates lists each visible date and its
   eligible open phases; marking.myMarks is the saved date/slot selection
   across phases. marking.provisional still describes each phase's date source.
2. setAvailability, input {"changes": [{"date": "YYYY-MM-DD", "slot": "AM" | "PM", "op": "add" | "remove"}]}.
   Send only the user's date/slot changes from marking.eligibleDates. A selection
   applies to every eligible open phase; remove unchecks it across non-terminal
   phases. Retry once with a fresh dashboard after CONFLICT.
   AM is 10:00-11:30 and PM is 15:00-16:30, cohort timezone (Singapore).
   A mark means "I am free then". Marking both AM and PM on one day means
   either works; it does not mean two sessions that day. Mark more dates than
   the number of sessions: the scheduler picks the common dates.
   The phase must be open; otherwise the call is refused.
3. respondToProposal, input {"proposalId": <number>, "available": true | false}.
   Only answer a proposal when the student told you their answer.
4. setEmail and confirmEmail change the student's email address. Do not call
   them unless the student asked you to.

## Working with the student's own calendar
Your own tools may read the student's calendar. The course app only needs the
AM/PM marks. Do not send calendar event details, titles or attendees to it.
Show the student the marks you plan to save and get their agreement first if
they have not already delegated that decision to you.

## Errors
A missing, unknown, expired or revoked link is refused with a 401. Do not retry
with variations.
`;
}
