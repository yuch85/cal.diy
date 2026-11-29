import { prisma } from "@calcom/prisma";

export type DashboardLessonState =
  // Phase not open yet: shown for orientation, no action possible.
  | "PHASE_NOT_OPEN"
  // Phase open, collecting, and the participant has no availability marks
  // at the current schedule revision (covers both never-responded and
  // re-poll after a reschedule, since a reschedule bumps the revision and
  // old marks stay audit-only).
  | "NEEDS_AVAILABILITY"
  // Participant has marks at the current revision; waiting on the cohort.
  | "RESPONDED"
  // Date locked: the session is scheduled. Show date/time from the
  // schedule; this is the only state presented as "confirmed".
  | "SCHEDULED"
  | "CANCELLED";

export type DashboardLesson = {
  lessonId: number;
  phase: "BASIC" | "ADVANCED";
  position: number;
  title: string;
  state: DashboardLessonState;
  lockedDate: string | null;
  lockedStartTime: string | null;
  lockedEndTime: string | null;
  scheduleRevision: number;
};

export type ParticipantDashboard = {
  cohortId: number;
  cohortName: string;
  timezone: string;
  openPhases: ("BASIC" | "ADVANCED")[];
  // Lessons needing the participant's action right now, for the
  // "needs your attention" section (YC, 29 Nov 2026).
  attention: DashboardLesson[];
  // Locked sessions only - never availability marks, which are responses,
  // not bookings.
  scheduled: DashboardLesson[];
  // Everything else (not-open phases, already responded).
  other: DashboardLesson[];
};

function isoDate(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function isoTime(d: Date | null): string | null {
  return d ? d.toISOString().slice(11, 16) : null;
}

// Participant-facing dashboard data (YC, 29 Nov 2026: a student's personal
// link shows confirmed sessions plus anything needing their attention -
// a class they have not responded to, or a rescheduled class needing fresh
// availability). Keyed by the durable membership, so the same handler
// serves the session flow and the participant-link flow, and identity
// survives link replacement.
export async function getDashboardForMembership(
  cohortId: number,
  membershipId: number
): Promise<ParticipantDashboard> {
  const cohort = await prisma.courseCohort.findUnique({
    where: { id: cohortId },
    include: {
      phaseOpenings: true,
      lessons: {
        orderBy: [{ phase: "asc" }, { position: "asc" }],
        include: {
          schedule: true,
          availabilities: {
            where: { membershipId },
            select: { revision: true },
            distinct: ["revision"],
          },
        },
      },
    },
  });
  if (!cohort) {
    throw new Error(`Cohort ${cohortId} not found`);
  }

  const openPhases = cohort.phaseOpenings.map((o) => o.phase) as ("BASIC" | "ADVANCED")[];

  const lessons: DashboardLesson[] = cohort.lessons.map((l) => {
    const schedule = l.schedule;
    const scheduleState = schedule?.state ?? "COLLECTING";
    const revision = schedule?.revision ?? 1;
    const phaseOpen = openPhases.includes(l.phase);
    const respondedAtCurrent = l.availabilities.some((a) => a.revision === revision);

    let state: DashboardLessonState;
    if (scheduleState === "CANCELLED") {
      state = "CANCELLED";
    } else if (scheduleState === "LOCKED") {
      state = "SCHEDULED";
    } else if (!phaseOpen) {
      state = "PHASE_NOT_OPEN";
    } else if (respondedAtCurrent) {
      state = "RESPONDED";
    } else {
      state = "NEEDS_AVAILABILITY";
    }

    return {
      lessonId: l.id,
      phase: l.phase,
      position: l.position,
      title: l.title,
      state,
      lockedDate: schedule ? isoDate(schedule.lockedDate) : null,
      lockedStartTime: schedule ? isoTime(schedule.lockedStartTime) : null,
      lockedEndTime: schedule ? isoTime(schedule.lockedEndTime) : null,
      scheduleRevision: revision,
    };
  });

  return {
    cohortId: cohort.id,
    cohortName: cohort.name,
    timezone: cohort.timezone,
    openPhases,
    attention: lessons.filter((l) => l.state === "NEEDS_AVAILABILITY"),
    scheduled: lessons.filter((l) => l.state === "SCHEDULED"),
    other: lessons.filter((l) => l.state === "PHASE_NOT_OPEN" || l.state === "RESPONDED" || l.state === "CANCELLED"),
  };
}
