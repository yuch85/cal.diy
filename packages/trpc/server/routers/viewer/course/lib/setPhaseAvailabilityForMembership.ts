import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { nowInCohort } from "./cohortTime";
import { isWorkingDay } from "./sgHolidays";
import type { AvailabilitySlot, CoursePhase } from "@calcom/prisma/enums";

export type AvailabilityMark = {
  // YYYY-MM-DD, wall-clock in the cohort timezone.
  date: string;
  slot: AvailabilitySlot;
};

export function dateToDbDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

// Replace-all semantics for one participant's availability on one phase,
// scoped to the CURRENT round revision: marks from older revisions are
// preserved for audit and never touched here. Marks are (date, AM|PM)
// pairs; duplicate marks in one submission are rejected, not silently
// collapsed.
export async function setPhaseAvailabilityForMembership({
  cohortId,
  phase,
  membershipId,
  revision,
  marks,
}: {
  cohortId: number;
  phase: CoursePhase;
  membershipId: number;
  revision: number;
  marks: AvailabilityMark[];
}) {
  const seen = new Set<string>();
  for (const m of marks) {
    const key = `${m.date}#${m.slot}`;
    if (seen.has(key)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Duplicate mark for ${m.date} ${m.slot}`,
      });
    }
    seen.add(key);
  }

  // Working days, not in the past (cohort timezone) - these hold with
  // or without a defined offered set (review finding, 29 Nov 2026:
  // weekend and past marks were accepted over the API under the
  // provisional window).
  const now = await nowInCohort(cohortId);
  for (const m of marks) {
    if (!isWorkingDay(m.date)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${m.date} is not a working day (Mon-Fri except Singapore public holidays)`,
      });
    }
    if (m.date < now.date) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${m.date} is in the past (cohort timezone ${now.timezone})`,
      });
    }
  }

  // When the instructor has defined the phase's offered dates, marks
  // outside them are rejected: the offered set is the date universe
  // (YC, 29 Nov 2026). With no offered set defined, marking stays open
  // and the dashboard's provisional window applies.
  const offered = await prisma.phaseOfferedDate.findMany({
    where: { cohortId, phase },
    select: { date: true },
  });
  if (offered.length > 0) {
    const allowed = new Set(offered.map((o) => o.date.toISOString().slice(0, 10)));
    const outside = marks.filter((m) => !allowed.has(m.date));
    if (outside.length > 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${outside[0].date} is not an offered date for this phase`,
      });
    }
  }

  const rows = marks.map((m) => ({
    cohortId,
    phase,
    membershipId,
    revision,
    date: dateToDbDate(m.date),
    slot: m.slot,
  }));

  await prisma.$transaction([
    prisma.phaseAvailability.deleteMany({ where: { cohortId, phase, membershipId, revision } }),
    prisma.phaseAvailability.createMany({ data: rows }),
  ]);

  return { count: rows.length };
}
