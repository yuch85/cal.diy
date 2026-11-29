import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

export type DashboardLessonState =
  // Assigned a confirmed date+time. Only this state is "confirmed";
  // availability marks are responses, never bookings.
  | "SCHEDULED"
  // Not yet assigned (phase collecting, common dates found, or not open).
  | "UNSCHEDULED";

export type DashboardLesson = {
  lessonId: number;
  phase: "BASIC" | "ADVANCED";
  position: number;
  title: string;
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

export type ParticipantDashboard = {
  cohortId: number;
  cohortName: string;
  timezone: string;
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
        orderBy: [{ phase: "asc" }, { position: "asc" }],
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
      attention.push({ phase, state: "PHASE_NOT_OPEN", roundRevision: revision, open });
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
    title: l.title,
    state: l.assignment ? ("SCHEDULED" as const) : ("UNSCHEDULED" as const),
    date: isoDate(l.assignment?.date),
    startTime: isoTime(l.assignment?.startTime),
    endTime: isoTime(l.assignment?.endTime),
  }));

  const scheduled = lessons
    .filter((l) => l.state === "SCHEDULED")
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || (a.startTime ?? "").localeCompare(b.startTime ?? ""));

  return {
    cohortId: cohort.id,
    cohortName: cohort.name,
    timezone: cohort.timezone,
    attention,
    scheduled,
    unscheduled: lessons.filter((l) => l.state === "UNSCHEDULED"),
    proposals,
  };
}
