# Course scheduling API (`viewer.course` + `publicViewer.course`)

Agent-callable surface for the course-scheduling feature. Written per
`Alice STYLE.md (Project Development Standards)`, section "API Stability:
Know Your Callers" (28 Nov 2026 revision).

## The model: a living course calendar

Availability is PHASE-WIDE (YC, 29 Nov 2026). Participants mark every
(date, slot) they can attend in an open phase - more marks than the
phase's session count X. The app finds X common slots for the admin to
confirm; lessons are assigned to slots in chronological teaching order. A
reschedule changes the date set and the remaining (not yet held) sessions
re-flow around the revised dates, keeping phase and position.

- Slots: `AM` = 10:00-11:30, `PM` = 15:00-16:30, cohort timezone (YC's
  fixed working-day session times). Marking both slots on one date means
  either works - the marks are alternatives, never consent to two
  sessions that day. Automatic proposals put sessions on SEPARATE days
  (YC, 29 Nov 2026); an explicit admin override may place two sessions
  on one day, in order (AM before PM) and only where availability covers
  the actual times.
- AM/PM are defaults, not hard limits: a participant can propose a custom
  session time (`PhaseTimeProposal`). A proposal needs an explicit
  availability response from every compulsory attendee for the exact
  proposed time and admin confirmation. An AM/PM tick never counts as
  agreement to a shifted time. Accepted proposals join the assignable
  pool at their exact times; for a lesson with required observers, those
  observers must have confirmed the proposal itself. Proposals belong to
  the round revision they were made under; a reschedule makes them
  stale.
- Session history is EXPLICIT, never inferred from the calendar
  (review finding, 29 Nov 2026): the instructor marks a delivered
  session HELD or a cancelled one CANCELLED
  (`lessons.setAssignmentStatus`); both survive every re-flow. An
  elapsed date alone marks nothing - a session earlier today is not
  proven delivered, and a past postponed session stays SCHEDULED and
  is re-flowed. A mis-marked lesson is corrected by setting the status
  again. UI may SUGGEST marking elapsed sessions; it never freezes
  them silently.
- Only HELD sessions pin the chronological floor and occupy real
  time. A CANCELLED occurrence implies no completed teaching: its
  slot is free to reuse, and it never pushes remaining sessions after
  its ghost date.
- A CANCELLED lesson drops out of the teaching sequence until the
  instructor restores it (`setAssignmentStatus` back to SCHEDULED,
  then re-propose). This is visible, never silent: the dashboard
  labels cancelled sessions as cancelled and flags each phase's
  cancelled-not-replaced count. One assignment row exists per lesson,
  so restoring and re-flowing OVERWRITES the cancelled row - there is
  no occurrence audit trail beyond the current row, and nothing here
  claims one.
- The read path is never status-blind: dashboard entries carry their
  true status (SCHEDULED / HELD / CANCELLED / UNSCHEDULED); a
  cancelled session is never displayed as a live confirmed session.
- No two sessions overlap in real time: assignments (default or
  override) are checked by actual start/end against held sessions and
  against each other, not just by chronological ordering.
- The instructor's connected calendars (e.g. Google Calendar, PRD req
  13 + 44) bound scheduling: any candidate slot - solver proposal or
  explicit admin override - overlapping a busy event on the
  instructor's connected calendar is rejected (never silently
  double-books the instructor). Busy times are read through cal.com's
  own CalendarManager freebusy path, never a direct Google call.
  Graceful no-op: with no connected calendar, or when a calendar fetch
  fails, scheduling behaves exactly as if the feature were absent.
- Observers never shape the common pool unless the instructor marks them
  required for a lesson (`LessonRequiredAttendee`); a required observer
  constrains only that lesson's assigned slot.

## Contract rules for agents

- This document is the current contract. Refresh it before each call; do
  not reuse a remembered request shape.
- Agent-only never means weaker authentication, permissions, validation or
  safety checks. Every procedure enforces the same membership/role gates
  as the UI.

## Auth model

- **Instructor / account-linked participants:** Cal session auth.
- **Account-less students:** bearer participant link
  (`CourseParticipantLink`, SHA-256 hashed at rest, expiring, revocable).
  The token resolves to the same durable `CourseMembership` and shares
  the same handlers. Unknown, revoked and expired tokens are rejected
  indistinguishably; `lastUsedAt` is recorded on each use. A token only
  ever reaches its own cohort's data.

## Procedures (agent-usable)

Session-authed (`viewer.course`):

| Procedure | Role | Notes |
| --- | --- | --- |
| `cohorts.create` | any authed user | creates cohort + instructor membership |
| `cohorts.listMine` | member | includes `openPhases` |
| `cohorts.openPhase` | instructor | idempotent batch release of a phase |
| `cohorts.myDashboard` | member | attention + scheduled sessions |
| `lessons.create` | instructor | |
| `lessons.setRequiredAttendees` | instructor | required observers per lesson |
| `availability.setMine` | member | `{cohortId, phase, marks: [{date, slot}]}`; phase must be open; replace-all at current revision |
| `availability.listForPhase` | instructor | per-participant marks + responded flags |
| `cohorts.setOfferedDates` | instructor | replaces the phase's offered dates (working days, cohort timezone, no past dates); a defined set is never empty (empty input rejected) - `clear: true` explicitly removes it; state gate + write in one serializable tx with CAS (CONFIRMED/CANCELLED -> CONFLICT), a COMMON_FOUND round drops back to COLLECTING so a previously reviewed set cannot confirm; marks outside the set are rejected at write time and ignored by the solver pool while a set is defined |
| `links.issue` | instructor | raw token returned once; distribution is a separate, user-approved step |
| `links.list` / `links.revoke` | instructor | |
| `cohorts.addParticipants` | instructor | account-less memberships; email-dedupe (unique + P2002 race-safe) |
| `rounds.requestReschedule` | compulsory attendee | revision bump + re-poll; duplicate requests join the open round (CAS) |
| `rounds.proposeSchedule` | instructor | default separate-days proposal; returns `proposalHash`; COLLECTING only |
| `rounds.confirmSchedule` | instructor | writes assignments. Computed set requires its `proposalHash` - confirms the exact set reviewed, CONFLICT if responses changed. Explicit `slots` override validated against pool/observers/order/real-interval overlap; same-day needs `allowSameDay: true`. Held/cancelled sessions are never re-flowed. All validation reads inside a serializable tx + CAS on (id, revision, state in COLLECTING/COMMON_FOUND): a confirm can never follow a confirm or clobber a reschedule |
| `lessons.setAssignmentStatus` | instructor | the ONLY way a session becomes history: explicit HELD (delivered) / CANCELLED; reversible (SCHEDULED re-includes in re-flow) |
| `rounds.respondToProposal` | member | per-person yes/no on the exact proposed time; stale-revision proposals rejected |
| `rounds.decideProposal` | instructor (accept/decline), proposer (withdraw) | accept blocked until every compulsory attendee confirmed the exact time |

Public (bearer token):

| Procedure | Notes |
| --- | --- |
| `publicViewer.course.dashboard` | same data as `cohorts.myDashboard` |
| `publicViewer.course.setAvailability` | `{token, changes}`; one date-slot diff applies to every eligible open phase. Legacy `{token, phase, marks}` remains during transition. |
| `publicViewer.course.respondToProposal` | `{token, proposalId, available}`; cross-cohort ids NOT_FOUND |

## Dashboard semantics

Phase-level attention states (explicit state machine):

- `PHASE_NOT_OPEN` - phase not released; no action possible.
- `NEEDS_AVAILABILITY` - phase open, no marks at the current round
  revision. Covers never-responded and re-poll after reschedule (a
  reschedule bumps the revision; old marks are audit-only).
- `RESPONDED` - marks exist at the current revision.

Lessons are `SCHEDULED` (has a confirmed `LessonAssignment`; only this is
"confirmed") or `UNSCHEDULED`.

## Notifications (design, sender + wording gated before any send)

One everyone-notice per change round (each recipient gets their own
portal link; tokens never cross recipients). Proposals and responses stay
on the dashboard with no per-response email. On admin confirmation, one
consolidated summary of all affected sessions. Duplicate requests join
the open round. Outbox rows are deduplicated per (round revision,
recipient, kind).

## Participant UI (v1)

`/course/join/[token]` (apps/web/modules/course/ParticipantJoinView.tsx):
the personal-link page - confirmed sessions with their true status
(Confirmed / Held / Cancelled), open custom-time proposals with explicit
yes/no, and the phase-wide availability board over the instructor-defined
offered dates for the phase (`PhaseOfferedDate`); when the instructor
has not set them yet, a provisional rolling 6-week weekday window
(`MARKING_WINDOW_WEEKS`, cohort timezone, author-chosen default - not a
product requirement) is shown and labelled provisional. Look and feel follows the ANGEL
deck language (YC, 29 Nov 2026): Guizang Editorial / Ink Monocle, Ink
Classic preset - tokens from the PUBLIC Open Design repo, no course
content. AM/PM marking is presented as alternatives, never two-session
consent.

## Instructor console (v1)

`/course/cohorts/[cohortId]` (apps/web/modules/course/InstructorCohortView.tsx):
the instructor's console - session history with explicit Mark held /
Cancel / Restore (the only way a session becomes history), per-phase
offered-date editor (`cohorts.setOfferedDates`), propose -> review the
exact set -> confirm with its `proposalHash`, and reschedule (re-poll).
A cancelled-not-replaced session is flagged until explicitly restored or
deliberately left dropped.

## DB verification prep

`scripts/verify-course-db.sh`: read-only checks to run against a real
database before any live migrate - required tables/constraints/enum
values, row counts, NULL-email and empty-displayName backfill risk,
rounds by state, assignments by status. Never mutates; never assumes an
empty DB.
