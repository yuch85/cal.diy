import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireMembership } from "../lib/auth";
import { planRoundOpenNotices, writeOutbox } from "../lib/outbox";
import type { TRequestRescheduleInputSchema } from "./rounds.schema";

type Options = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TRequestRescheduleInputSchema;
};

// A reschedule request moves a CONFIRMED round back to COLLECTING and
// bumps the revision: a fresh re-poll never counts stale marks, and the
// remaining sessions re-flow around the new date set once the admin
// confirms (living course calendar, YC 29 Nov 2026). Existing
// LessonAssignments stay until the admin confirms the replacement set -
// the old confirmed schedule survives while the re-poll is pending.
// Requesters: students, the instructor, and observers required on at
// least one lesson of the phase. Duplicate requests while a re-poll is
// already open join the existing round (no new round, no new notice -
// anti-spam rule, YC 29 Nov 2026).
export const requestRescheduleHandler = async ({ ctx, input }: Options) => {
  const membership = await requireMembership(input.cohortId, ctx.user.id);
  if (membership.role === "OBSERVER") {
    const required = await prisma.lessonRequiredAttendee.findFirst({
      where: { membershipId: membership.id, lesson: { cohortId: input.cohortId, phase: input.phase } },
    });
    if (!required) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Observers can request a reschedule only for lessons where they are required",
      });
    }
  }

  const round = await prisma.phaseSchedulingRound.findUnique({
    where: { cohortId_phase: { cohortId: input.cohortId, phase: input.phase } },
  });
  if (!round) {
    throw new TRPCError({ code: "NOT_FOUND", message: "This phase has no scheduling round yet" });
  }
  if (round.state === "COLLECTING" || round.state === "COMMON_FOUND") {
    // A poll is already open; the request joins it.
    return { revision: round.revision, state: round.state, joinedExistingRound: true };
  }
  if (round.state === "CANCELLED") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This phase is cancelled" });
  }

  // Compare-and-swap: only a round still CONFIRMED is bumped. Two
  // concurrent requests cannot double-bump; the loser re-reads and joins
  // the round the winner opened.
  const cas = await prisma.phaseSchedulingRound.updateMany({
    where: { id: round.id, state: "CONFIRMED" },
    data: { state: "COLLECTING", revision: { increment: 1 } },
  });
  if (cas.count === 0) {
    const now = await prisma.phaseSchedulingRound.findUnique({ where: { id: round.id } });
    if (now && (now.state === "COLLECTING" || now.state === "COMMON_FOUND")) {
      return { revision: now.revision, state: now.state, joinedExistingRound: true };
    }
    throw new TRPCError({ code: "CONFLICT", message: "The round changed while requesting; retry" });
  }
  // Winner of the CAS only: one everyone-notice for this round revision
  // (DB row per cohort member with an email; nothing is sent here).
  // Duplicate requests joined above and write nothing.
  const members = await prisma.courseMembership.findMany({
    where: { cohortId: input.cohortId },
    select: { id: true, email: true },
  });
  await writeOutbox(
    prisma,
    planRoundOpenNotices(
      { cohortId: input.cohortId, roundId: round.id, revision: round.revision + 1, phase: input.phase },
      members.map((m) => ({ membershipId: m.id, email: m.email }))
    )
  );
  return { revision: round.revision + 1, state: "COLLECTING" as const, joinedExistingRound: false };
};
