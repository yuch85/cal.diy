# Course scheduling API (`viewer.course`)

Agent-callable surface for the course-scheduling feature. Written per
`Alice STYLE.md (Project Development Standards)`, section "API Stability:
Know Your Callers" (28 Nov 2026 revision).

## Contract rules for agents

- This document is the current contract. Refresh it before each call; do
  not reuse a remembered request shape (STYLE.md: agent-facing docs are the
  contract and may change quickly).
- Agent-only never means weaker authentication, permissions, validation or
  safety checks. Every procedure enforces the same membership/role gates
  as the UI.
- Procedures marked **agent-usable** are safe to call programmatically.
  Unmarked procedures are internal UI endpoints; do not call them from
  saved scripts.

## Auth model

- **Instructor / account-linked participants:** Cal session auth. The
  caller must hold a `CourseMembership` in the cohort; instructor-only
  mutations additionally require `role = INSTRUCTOR`.
- **Account-less students:** bearer participant link
  (`CourseParticipantLink`, SHA-256 hashed at rest, expiring, revocable).
  The token flow resolves to the same durable `CourseMembership` record
  and shares the same handlers, so isolation rules are identical.
  Public by-token procedures live under `publicViewer.course` and call the
  same `lib/` handlers (below).

No procedure accepts another participant's identity as input; the caller's
membership is always resolved from the session or token.

## Procedures (agent-usable)

| Procedure | Role | Notes |
| --- | --- | --- |
| `cohorts.create` | any authed user | creates cohort + instructor membership |
| `cohorts.listMine` | member | includes `openPhases` |
| `cohorts.openPhase` | instructor | idempotent batch release of a phase for availability collection |
| `cohorts.myDashboard` | member | confirmed sessions + attention items; see states below |
| `lessons.create` | instructor | |
| `lessons.setRequiredAttendees` | instructor | required observers per lesson |
| `availability.setMine` | member | gated on phase open; replace-all at current revision |
| `availability.listForLesson` | instructor | participants never see each other's marks |
| `links.issue` | instructor | raw token returned once; distribution is a separate, user-approved step |
| `links.list` / `links.revoke` | instructor | |

Public (bearer token, agent-usable):

| Procedure | Auth | Notes |
| --- | --- | --- |
| `publicViewer.course.dashboard` | participant link token | same data/states as `cohorts.myDashboard` |
| `publicViewer.course.setAvailability` | participant link token | same phase gate + revision semantics; cross-cohort lesson ids return NOT_FOUND |

Unknown, revoked and expired tokens are rejected indistinguishably;
`lastUsedAt` is recorded on each use. A token only ever reaches its own
cohort's data.

## Dashboard states (`cohorts.myDashboard`)

Explicit state machine per STYLE.md "Explicit State Machines". A lesson is
in exactly one state:

- `PHASE_NOT_OPEN` — phase not released yet; no action possible.
- `NEEDS_AVAILABILITY` — phase open, collecting, no marks at the current
  `schedule.revision`. Covers both never-responded and re-poll after a
  reschedule (a reschedule bumps the revision; old marks are audit-only).
- `RESPONDED` — marks exist at the current revision; waiting on cohort.
- `SCHEDULED` — date locked. Only this state is "confirmed"; availability
  marks are responses, never bookings.
- `CANCELLED` — session cancelled.

`lockedDate`/`lockedStartTime`/`lockedEndTime` are populated for
`SCHEDULED` and also during a re-poll (the previous confirmed date stays
visible until a new lock replaces it).

## Availability semantics

- Wall-clock dates/times in the cohort timezone (v1: Asia/Singapore).
- Replace-all per lesson at the current revision; a whole-day mark is
  exclusive with timed windows on the same date.
- Observers never block the common-date intersection unless the instructor
  marks them required for that lesson.
