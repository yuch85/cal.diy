import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { getOrCreateRound, requireInstructor } from "../lib/auth";
import { isWorkingDay } from "../lib/sgHolidays";
import { mapSerializationConflict } from "../lib/txErrors";
import { nowInCohort } from "../lib/cohortTime";
import { dateToDbDate } from "../lib/setPhaseAvailabilityForMembership";
import type { TSetOfferedDatesInputSchema } from "./setOfferedDates.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

// The instructor defines the dates a phase can be scheduled on (YC, 29
// Nov 2026: phase-wide availability over the offered dates; a computed
// default window never replaces the instructor's own dates). Working
// days only, none in the past (cohort timezone). Replacing the set is
// allowed only while the round is COLLECTING/COMMON_FOUND - after a
// confirmation the date universe is locked until a reschedule.
export const setOfferedDatesHandler = async ({ ctx, input }: Ctx & { input: TSetOfferedDatesInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const round = await getOrCreateRound(input.cohortId, input.phase);
  if (!input.clear && (!input.dates || input.dates.length === 0)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Provide dates (non-empty) to define the offered set, or clear: true to remove it",
    });
  }
  const now = await nowInCohort(input.cohortId);
  const seen = new Set<string>();
  for (const d of input.dates ?? []) {
    if (seen.has(d)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Duplicate date ${d}` });
    }
    seen.add(d);
    if (!isWorkingDay(d)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `${d} is not a working day (Mon-Fri except Singapore public holidays)`,
      });
    }
    if (d < now.date) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${d} is in the past (cohort timezone ${now.timezone})` });
    }
  }
  // State gate and write in one serializable transaction with a CAS on
  // the round (review finding, 29 Nov 2026: a read-then-write race let
  // a confirm land between the check and the write). The CAS also
  // returns a COMMON_FOUND round to COLLECTING: the previously found
  // common set was computed against the old date universe, so it is no
  // longer a valid reviewed proposal. Marks themselves are NOT deleted
  // or revision-bumped - valid availability inside the new set keeps
  // counting; the solver's pool filter ignores marks outside it.
  await mapSerializationConflict(() =>
    prisma.$transaction(
    async (tx) => {
    const cas = await tx.phaseSchedulingRound.updateMany({
      where: { id: round.id, revision: round.revision, state: { in: ["COLLECTING", "COMMON_FOUND"] } },
      data: { state: "COLLECTING" },
    });
    if (cas.count === 0) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "Cannot change offered dates while the round is CONFIRMED/CANCELLED or changed concurrently; request a reschedule first",
      });
    }
    await tx.phaseOfferedDate.deleteMany({ where: { cohortId: input.cohortId, phase: input.phase } });
    if (!input.clear && input.dates) {
      await tx.phaseOfferedDate.createMany({
        data: input.dates.map((d) => ({ cohortId: input.cohortId, phase: input.phase, date: dateToDbDate(d) })),
      });
    }
    },
    { isolationLevel: "Serializable" }
    )
  );
  return { cohortId: input.cohortId, phase: input.phase, dates: [...seen].sort(), cleared: input.clear === true };
};
