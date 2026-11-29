import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { getOrCreateRound, requireInstructor } from "../lib/auth";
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
  if (round.state === "CONFIRMED" || round.state === "CANCELLED") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Cannot change offered dates while the round is ${round.state}; request a reschedule first`,
    });
  }
  const now = await nowInCohort(input.cohortId);
  const seen = new Set<string>();
  for (const d of input.dates) {
    if (seen.has(d)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Duplicate date ${d}` });
    }
    seen.add(d);
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${d} is not a working day` });
    }
    if (d < now.date) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${d} is in the past (cohort timezone ${now.timezone})` });
    }
  }
  await prisma.$transaction([
    prisma.phaseOfferedDate.deleteMany({ where: { cohortId: input.cohortId, phase: input.phase } }),
    prisma.phaseOfferedDate.createMany({
      data: input.dates.map((d) => ({ cohortId: input.cohortId, phase: input.phase, date: dateToDbDate(d) })),
    }),
  ]);
  return { cohortId: input.cohortId, phase: input.phase, dates: [...seen].sort() };
};
