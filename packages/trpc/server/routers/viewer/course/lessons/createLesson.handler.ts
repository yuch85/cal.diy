import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TCreateLessonInputSchema } from "./createLesson.schema";

type CreateLessonOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TCreateLessonInputSchema;
};

export const createLessonHandler = async ({ ctx, input }: CreateLessonOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);

  try {
    return await prisma.courseLesson.create({
      data: {
        cohortId: input.cohortId,
        phase: input.phase,
        position: input.position,
        title: input.title,
        length: input.length,
        modePolicy: input.modePolicy ?? "EITHER",
        instructorId: ctx.user.id,
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("Unique constraint")) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `A ${input.phase} lesson at position ${input.position} already exists in this cohort`,
      });
    }
    throw err;
  }
};
