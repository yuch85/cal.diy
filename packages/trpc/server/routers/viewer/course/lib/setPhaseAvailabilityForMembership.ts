import { prisma } from "@calcom/prisma";
import type { AvailabilitySlot, CoursePhase } from "@calcom/prisma/enums";
import { TRPCError } from "@trpc/server";
import { nowInCohort } from "./cohortTime";
import { workingDayProblem } from "./sgHolidays";
import { mapSerializationConflict } from "./txErrors";

export type AvailabilityMark = {
  // YYYY-MM-DD, wall-clock in the cohort timezone.
  date: string;
  slot: AvailabilitySlot;
};

export function dateToDbDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

// Marks are (date, AM|PM) pairs; duplicate marks in one submission are
// rejected, not silently collapsed. A save replaces the submitted dates'
// slots and leaves marks on other dates untouched.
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
    const problem = workingDayProblem(m.date);
    if (problem) throw new TRPCError({ code: "BAD_REQUEST", message: problem });
    if (m.date < now.date) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${m.date} is in the past (cohort timezone ${now.timezone})`,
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

  // A save is a diff within the membership/revision scope. When an offered
  // set exists, only its dates are in the student's current selection
  // domain; retain marks on dates removed from that set.
  await mapSerializationConflict(() =>
    prisma.$transaction(
      async (tx) => {
        // Read offered dates in the same serializable transaction as the diff.
        // Otherwise an instructor narrowing the date set could race a save that
        // still treats a newly out-of-set mark as deselectable.
        const offered = await tx.phaseOfferedDate.findMany({
          where: { cohortId, phase },
          select: { date: true },
        });
        if (offered.length > 0) {
          const allowed = new Set(offered.map((o) => o.date.toISOString().slice(0, 10)));
          const outside = marks.find((m) => !allowed.has(m.date));
          if (outside) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `${outside.date} is not an offered date for this phase`,
            });
          }
        }

        const existing = await tx.phaseAvailability.findMany({
          where: { cohortId, phase, membershipId, revision },
          select: { date: true, slot: true },
        });
        const offeredDates = new Set(offered.map((o) => o.date.toISOString()));
        const submittedKeys = new Set(rows.map((row) => `${row.date.toISOString()}#${row.slot}`));
        const existingKeys = new Set(existing.map((row) => `${row.date.toISOString()}#${row.slot}`));
        const deselected = existing.filter(
          (row) =>
            (offeredDates.size === 0 || offeredDates.has(row.date.toISOString())) &&
            !submittedKeys.has(`${row.date.toISOString()}#${row.slot}`)
        );
        const newlySelected = rows.filter(
          (row) => !existingKeys.has(`${row.date.toISOString()}#${row.slot}`)
        );

        if (deselected.length > 0) {
          await tx.phaseAvailability.deleteMany({
            where: {
              cohortId,
              phase,
              membershipId,
              revision,
              OR: deselected.map(({ date, slot }) => ({ date, slot })),
            },
          });
        }
        if (newlySelected.length > 0) {
          await tx.phaseAvailability.createMany({ data: newlySelected });
        }
      },
      { isolationLevel: "Serializable" }
    )
  );

  return { count: rows.length };
}
