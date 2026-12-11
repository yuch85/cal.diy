import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { getOrCreateRound, requireInstructor } from "../lib/auth";
import type { TListForPhaseInputSchema } from "./listForPhase.schema";

type ListForPhaseOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TListForPhaseInputSchema;
};

// Instructor-only overview: every membership and their marks at the
// current round revision, including who has not responded. Instructor-only:
// participants never see each other's availability.
export const listForPhaseHandler = async ({ ctx, input }: ListForPhaseOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const round = await getOrCreateRound(input.cohortId, input.phase);
  const memberships = await prisma.courseMembership.findMany({
    where: { cohortId: input.cohortId },
    include: {
      availabilities: {
        where: { phase: input.phase, revision: round.revision },
        select: { date: true, slot: true },
        orderBy: [{ date: "asc" }, { slot: "asc" }],
      },
    },
    orderBy: { id: "asc" },
  });
  return {
    revision: round.revision,
    state: round.state,
    participants: memberships.map((m) => ({
      membershipId: m.id,
      displayName: m.displayName,
      role: m.role,
      responded: m.availabilities.length > 0,
      marks: m.availabilities.map((a) => ({
        date: a.date.toISOString().slice(0, 10),
        slot: a.slot,
      })),
    })),
  };
};
