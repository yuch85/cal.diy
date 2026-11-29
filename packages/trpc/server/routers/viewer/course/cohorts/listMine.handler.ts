import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

type ListMineOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

export const listMineCohortsHandler = async ({ ctx }: ListMineOptions) => {
  const memberships = await prisma.courseMembership.findMany({
    where: { userId: ctx.user.id },
    include: { cohort: { include: { phaseOpenings: true } } },
    orderBy: { id: "desc" },
  });
  return memberships.map((m) => ({
    cohortId: m.cohortId,
    name: m.cohort.name,
    timezone: m.cohort.timezone,
    role: m.role,
    openPhases: m.cohort.phaseOpenings.map((o) => o.phase),
  }));
};
