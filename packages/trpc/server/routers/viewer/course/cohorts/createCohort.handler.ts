import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import type { TCreateCohortInputSchema } from "./createCohort.schema";

type CreateCohortOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TCreateCohortInputSchema;
};

export const createCohortHandler = async ({ ctx, input }: CreateCohortOptions) => {
  const timezone = input.timezone ?? "Asia/Singapore";
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Unknown timezone: ${timezone}` });
  }

  return prisma.$transaction(async (tx) => {
    const cohort = await tx.courseCohort.create({
      data: { name: input.name, timezone },
    });
    await tx.courseMembership.create({
      data: {
        cohortId: cohort.id,
        userId: ctx.user.id,
        displayName: ctx.user.name ?? ctx.user.email ?? "Instructor",
        email: ctx.user.email ?? null,
        role: "INSTRUCTOR",
      },
    });
    return cohort;
  });
};
