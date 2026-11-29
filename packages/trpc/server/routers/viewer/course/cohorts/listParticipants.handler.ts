import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TListParticipantsInputSchema } from "./listParticipants.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

// Instructor-only roster for the add/manage-participants console
// section (YC, 29 Nov 2026: instructor adds and corrects participant
// details). Includes the notice-contact state (email + whether the
// participant confirmed it on their own portal) so the instructor can
// see who notices can actually reach before any dispatch is approved.
export const listParticipantsHandler = async ({ ctx, input }: Ctx & { input: TListParticipantsInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const memberships = await prisma.courseMembership.findMany({
    where: { cohortId: input.cohortId },
    select: {
      id: true,
      displayName: true,
      email: true,
      emailConfirmedAt: true,
      role: true,
      userId: true,
    },
    orderBy: [{ role: "asc" }, { displayName: "asc" }],
  });
  return {
    cohortId: input.cohortId,
    participants: memberships.map((m) => ({
      membershipId: m.id,
      displayName: m.displayName,
      email: m.email,
      emailConfirmed: m.emailConfirmedAt !== null,
      role: m.role,
      accountLinked: m.userId !== null,
    })),
  };
};
