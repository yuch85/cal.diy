import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { CourseRole } from "@calcom/prisma/enums";

import { nowInCohort } from "./cohortTime";
import { HOLIDAY_COVERAGE_END, isHolidayListCovered, isWorkingDay } from "./sgHolidays";

export type DashboardLessonState =
  // Assigned a confirmed date+time. Only this state is "confirmed";
  // availability marks are responses, never bookings.
  | "SCHEDULED"
  // Delivered (instructor-marked, lessons.setAssignmentStatus). History,
  // shown as held - never silently re-flowed.
  | "HELD"
  // Cancelled by the instructor. Shown as cancelled, NEVER as a live
  // confirmed session (review finding, 29 Nov 2026: the read path must
  // not be status-blind), and the lesson stays out of the teaching
  // sequence until the instructor restores it.
  | "CANCELLED"
  // Not yet assigned (phase collecting, common dates found, or not open).
  | "UNSCHEDULED";

export type DashboardLesson = {
  lessonId: number;
  phase: "BASIC" | "ADVANCED";
  position: number;
  // LESSON shows "<Phase> <position>. title"; EVENT shows its title only.
  kind: "LESSON" | "EVENT";
  sequence: number;
  title: string;
  length: number;
  meetingUrl: string | null;
  state: DashboardLessonState;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
};

export type PhaseAttentionState =
  // Phase open, collecting, and the participant has no marks at the
  // current round revision (covers never-responded and re-poll after a
  // reschedule, since a reschedule bumps the revision and old marks stay
  // audit-only).
  | "NEEDS_AVAILABILITY"
  // Marks exist at the current revision; waiting on the cohort/admin.
  | "RESPONDED"
  // Phase not open; no action possible.
  | "PHASE_NOT_OPEN";

export type PhaseAttention = {
  phase: "BASIC" | "ADVANCED";
  state: PhaseAttentionState;
  roundRevision: number;
  open: boolean;
  // Lessons whose only occurrence was CANCELLED and that therefore
  // dropped out of the teaching sequence: visible, never silent. The
  // instructor restores one with lessons.setAssignmentStatus (SCHEDULED)
  // and re-proposes, or deliberately leaves it dropped.
  cancelledNotReplaced: number;
};

export type ProposalCard = {
  proposalId: number;
  phase: "BASIC" | "ADVANCED";
  date: string;
  startTime: string;
  endTime: string;
  proposedByName: string;
  myResponse: boolean | null;
};

// v1 marking window: rolling weekdays (YC, 29 Nov 2026: sessions are on
// working days) from today in the cohort timezone. Instructor-defined
// windows are a future slice; the solver only ever picks dates with
// actual marks, so the window bounds what can be offered, never what is
// scheduled.
export const MARKING_WINDOW_WEEKS = 6;
export const MARKING_WINDOW_MAX_DATES = 30;

export type MarkingBoard = {
  // Candidate dates participants can mark per phase, YYYY-MM-DD cohort
  // wall-clock. When the instructor has defined offered dates for a
  // phase, this IS that set (provisional[phase]=false). A phase with no
  // offered dates of its own gets the rolling weekday window, a
  // provisional convenience that never replaces instructor-defined
  // dates (provisional[phase]=true) - per phase, so defining one
  // phase's set never blanks the other phase's board while its API
  // still accepts working-day future marks.
  datesByPhase: Record<"BASIC" | "ADVANCED", string[]>;
  provisional: Record<"BASIC" | "ADVANCED", boolean>;
  // Set when the provisional window was cut because the public-holiday
  // list ends (ADR-12): the window never guesses past that date.
  holidayListEndsAt?: string;
  // This membership's marks at each phase's CURRENT round revision
  // (older revisions are audit-only after a reschedule).
  myMarks: { date: string; slot: "AM" | "PM" }[];
  eligibleDates: { date: string; phases: ("BASIC" | "ADVANCED")[]; editable: boolean }[];
  lockedMarks: string[];
};

export type ParticipantDashboard = {
  cohortId: number;
  cohortName: string;
  timezone: string;
  // This membership's own details, for the portal's notice-contact email.
  profile: {
    displayName: string;
    email: string | null;
    emailConfirmed: boolean;
    role: CourseRole;
  };
  marking: MarkingBoard;
  // Phase-level attention items for the "needs your attention" section
  // (YC, 29 Nov 2026).
  attention: PhaseAttention[];
  // Assigned sessions only, chronological.
  scheduled: DashboardLesson[];
  unscheduled: DashboardLesson[];
  // Open custom-time proposals in this cohort (YC, 29 Nov 2026: earlier/
  // later proposals need each person's explicit answer; they surface
  // here, not by per-response email).
  proposals: ProposalCard[];
};

function isoDate(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function isoTime(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(11, 16) : null;
}

// Participant-facing dashboard data (YC, 29 Nov 2026: a student's personal
// link shows confirmed sessions plus anything needing their attention).
// Keyed by the durable membership so the session flow and the
// participant-link flow share this handler and identity survives link
// replacement. The membership must belong to the cohort - pairing is
// enforced here, never assumed from the caller.
export async function getDashboardForMembership(
  cohortId: number,
  membershipId: number
): Promise<ParticipantDashboard> {
  const membership = await prisma.courseMembership.findUnique({ where: { id: membershipId } });
  if (!membership || membership.cohortId !== cohortId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Participant not found in this cohort" });
  }

  const cohort = await prisma.courseCohort.findUnique({
    where: { id: cohortId },
    include: {
      phaseOpenings: true,
      rounds: true,
      lessons: {
        orderBy: [{ phase: "asc" }, { sequence: "asc" }, { position: "asc" }, { id: "asc" }],
        include: { assignment: true },
      },
    },
  });
  if (!cohort) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Cohort not found" });
  }

  const phases: ("BASIC" | "ADVANCED")[] = ["BASIC", "ADVANCED"];
  const attention: PhaseAttention[] = [];
  for (const phase of phases) {
    const open = cohort.phaseOpenings.some((o) => o.phase === phase);
    const round = cohort.rounds.find((r) => r.phase === phase);
    const revision = round?.revision ?? 1;
    if (!open) {
      attention.push({
        phase,
        state: "PHASE_NOT_OPEN",
        roundRevision: revision,
        open,
        cancelledNotReplaced: 0,
      });
      continue;
    }
    const markCount = await prisma.phaseAvailability.count({
      where: { cohortId, phase, membershipId, revision },
    });
    attention.push({
      phase,
      state: markCount > 0 ? "RESPONDED" : "NEEDS_AVAILABILITY",
      roundRevision: revision,
      open,
      cancelledNotReplaced: 0, // filled below once lessons are known
    });
  }

  const proposalRows = await prisma.phaseTimeProposal.findMany({
    where: { cohortId, state: "PROPOSED" },
    include: {
      proposedBy: { select: { displayName: true } },
      responses: { where: { membershipId }, select: { available: true } },
    },
    orderBy: [{ date: "asc" }, { startTime: "asc" }],
  });
  const proposals: ProposalCard[] = proposalRows.map((p) => ({
    proposalId: p.id,
    phase: p.phase,
    date: p.date.toISOString().slice(0, 10),
    startTime: p.startTime.toISOString().slice(11, 16),
    endTime: p.endTime.toISOString().slice(11, 16),
    proposedByName: p.proposedBy.displayName,
    myResponse: p.responses.length ? p.responses[0].available : null,
  }));

  const lessons: DashboardLesson[] = cohort.lessons.map((l) => ({
    lessonId: l.id,
    phase: l.phase,
    position: l.position,
    kind: l.kind,
    sequence: l.sequence,
    title: l.title,
    length: l.length,
    meetingUrl: l.meetingUrl ?? null,
    state: l.assignment ? l.assignment.status : ("UNSCHEDULED" as const),
    date: isoDate(l.assignment?.date),
    startTime: isoTime(l.assignment?.startTime),
    endTime: isoTime(l.assignment?.endTime),
  }));

  for (const a of attention) {
    a.cancelledNotReplaced = lessons.filter((l) => l.phase === a.phase && l.state === "CANCELLED").length;
  }

  // Every assigned lesson, with its true status, chronological: upcoming
  // SCHEDULED, delivered HELD and cancelled CANCELLED are all visible as
  // what they are.
  const scheduled = lessons
    .filter((l) => l.state !== "UNSCHEDULED")
    .sort(
      (a, b) =>
        (a.date ?? "").localeCompare(b.date ?? "") || (a.startTime ?? "").localeCompare(b.startTime ?? "")
    );

  const offeredRows = await prisma.phaseOfferedDate.findMany({
    where: { cohortId },
    select: { phase: true, date: true },
    orderBy: { date: "asc" },
  });
  // Per phase: a defined set bounds that phase; a phase without one
  // falls back to the provisional rolling weekday window on its own.
  const { date: today } = await nowInCohort(cohortId);
  const windowDates: string[] = [];
  let holidayListEndsAt: string | undefined;
  {
    const start = new Date(`${today}T00:00:00Z`);
    for (let i = 0; windowDates.length < MARKING_WINDOW_MAX_DATES && i < MARKING_WINDOW_WEEKS * 7; i++) {
      const d = new Date(start.getTime() + i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      if (!isHolidayListCovered(iso)) {
        holidayListEndsAt = HOLIDAY_COVERAGE_END;
        break;
      }
      if (!isWorkingDay(iso)) continue;
      windowDates.push(iso);
    }
  }
  const datesByPhase: MarkingBoard["datesByPhase"] = { BASIC: [], ADVANCED: [] };
  const provisional: MarkingBoard["provisional"] = { BASIC: true, ADVANCED: true };
  for (const phase of ["BASIC", "ADVANCED"] as const) {
    const rows = offeredRows.filter((o) => o.phase === phase);
    if (rows.length > 0) {
      datesByPhase[phase] = rows.map((o) => o.date.toISOString().slice(0, 10));
      provisional[phase] = false;
    } else {
      datesByPhase[phase] = windowDates;
    }
  }
  const myMarkRows = await prisma.phaseAvailability.findMany({
    where: { cohortId, membershipId },
    select: { phase: true, revision: true, date: true, slot: true },
  });
  const currentMarks = new Map<string, { date: string; slot: "AM" | "PM" }>();
  for (const mark of myMarkRows) {
    const round = cohort.rounds.find((r) => r.phase === mark.phase);
    const revision = round?.revision ?? 1;
    if (mark.revision !== revision) continue;
    const date = mark.date.toISOString().slice(0, 10);
    currentMarks.set(`${date}#${mark.slot}`, { date, slot: mark.slot });
  }
  const eligibleDatesByDate = new Map<string, Set<"BASIC" | "ADVANCED">>();
  for (const phase of phases) {
    const round = cohort.rounds.find((r) => r.phase === phase);
    if (!cohort.phaseOpenings.some((opening) => opening.phase === phase)) continue;
    for (const date of datesByPhase[phase]) {
      const eligible = eligibleDatesByDate.get(date) ?? new Set<"BASIC" | "ADVANCED">();
      const state = round?.state;
      if (state !== "CONFIRMED" && state !== "CANCELLED") eligible.add(phase);
      eligibleDatesByDate.set(date, eligible);
    }
  }
  const roundStates = new Map(cohort.rounds.map((round) => [round.phase, round.state]));
  const terminalPhases = new Set<"BASIC" | "ADVANCED">(
    phases.filter((phase) => {
      const state = roundStates.get(phase);
      return state === "CONFIRMED" || state === "CANCELLED";
    })
  );
  const editablePhases = new Set<"BASIC" | "ADVANCED">(
    cohort.phaseOpenings.map((opening) => opening.phase).filter((phase) => !terminalPhases.has(phase))
  );
  const lockedMarks = Array.from(currentMarks.keys()).filter((key) => {
    const terminalRowExists = myMarkRows.some((mark) => {
      const state = roundStates.get(mark.phase);
      return (
        (state === "CONFIRMED" || state === "CANCELLED") &&
        `${mark.date.toISOString().slice(0, 10)}#${mark.slot}` === key &&
        mark.revision === (cohort.rounds.find((round) => round.phase === mark.phase)?.revision ?? 1)
      );
    });
    const hasEditableMark = myMarkRows.some((mark) => {
      const rowKey = `${mark.date.toISOString().slice(0, 10)}#${mark.slot}`;
      return (
        rowKey === key &&
        editablePhases.has(mark.phase) &&
        mark.revision === (cohort.rounds.find((round) => round.phase === mark.phase)?.revision ?? 1)
      );
    });
    return terminalRowExists && !hasEditableMark;
  });
  const eligibleDates = Array.from(eligibleDatesByDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, eligiblePhases]) => ({
      date,
      phases: Array.from(eligiblePhases),
      editable: eligiblePhases.size > 0,
    }));

  return {
    cohortId: cohort.id,
    cohortName: cohort.name,
    timezone: cohort.timezone,
    // This membership's own details, so the portal can show and confirm
    // the notice-contact email (YC, 29 Nov 2026: participant self-entry
    // through the personal link).
    profile: {
      displayName: membership.displayName,
      email: membership.email,
      emailConfirmed: membership.emailConfirmedAt !== null,
      role: membership.role,
    },
    marking: {
      datesByPhase,
      provisional,
      myMarks: Array.from(currentMarks.values()).sort(
        (a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot)
      ),
      eligibleDates,
      lockedMarks,
      ...(holidayListEndsAt ? { holidayListEndsAt } : {}),
    },
    attention,
    scheduled,
    unscheduled: lessons.filter((l) => l.state === "UNSCHEDULED"),
    proposals,
  };
}
