import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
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
