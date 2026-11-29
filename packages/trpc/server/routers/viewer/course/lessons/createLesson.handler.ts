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

// Internal ids for EVENT rows start above any numbered-lesson position
// (lessons are 1-100), so the (cohort, phase, position) unique key never
// collides and an event's id is never shown.
const EVENT_POSITION_FLOOR = 1000;

// Teaching-order key for a new EVENT between two neighbours (prev may be
// null = start of the phase, next may be null = end). Returns null when the
// gap between the neighbours can no longer be split: sequences are doubles,
// so the midpoint must be strictly between them. A caller then gets a clear
// error instead of a silent tie.
export function sequenceBetween(prev: number | null, next: number | null): number | null {
  if (prev === null && next === null) return 1;
  if (prev === null) return (next as number) - 1;
  if (next === null) return prev + 0.5;
  const mid = prev + (next - prev) / 2;
  return mid > prev && mid < next ? mid : null;
}

export const createLessonHandler = async ({ ctx, input }: CreateLessonOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);

  if (input.kind === "EVENT") {
    return createEvent(ctx.user.id, input);
  }

  try {
    return await prisma.courseLesson.create({
      data: {
        cohortId: input.cohortId,
        phase: input.phase,
        position: input.position as number,
        sequence: input.position as number,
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

async function createEvent(instructorId: number, input: TCreateLessonInputSchema) {
  try {
    // Serializable: two concurrent creates "after the same lesson" cannot
    // both read the same neighbours and take the same sequence; one aborts
    // and is told to retry.
    return await prisma.$transaction(
      async (tx) => {
        const items = await tx.courseLesson.findMany({
          where: { cohortId: input.cohortId, phase: input.phase },
          orderBy: [{ sequence: "asc" }, { position: "asc" }, { id: "asc" }],
          select: { id: true, sequence: true, position: true, assignment: { select: { status: true } } },
        });
        let idx = -1; // index of the item to place after; -1 = first
        if (input.placeAfterLessonId != null) {
          idx = items.findIndex((i) => i.id === input.placeAfterLessonId);
          if (idx === -1) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "placeAfterLessonId is not an item of this cohort phase" });
          }
        }
        const prev = idx >= 0 ? items[idx] : null;
        const next = idx + 1 < items.length ? items[idx + 1] : null;
        // A delivered session is history. A new event cannot be slotted
        // before one: it would sit earlier in the teaching order than
        // something already held, which the chronological rule cannot honour.
        if (items.slice(idx + 1).some((i) => i.assignment?.status === "HELD")) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "An event cannot be placed before a session that has already been delivered",
          });
        }
        const sequence = sequenceBetween(prev?.sequence ?? null, next?.sequence ?? null);
        if (sequence === null) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "No room left to place an event at that spot in the teaching order",
          });
        }
        const position = Math.max(EVENT_POSITION_FLOOR - 1, ...items.map((i) => i.position)) + 1;
        return tx.courseLesson.create({
          data: {
            cohortId: input.cohortId,
            phase: input.phase,
            kind: "EVENT",
            position,
            sequence,
            title: input.title,
            length: input.length,
            modePolicy: input.modePolicy ?? "EITHER",
            instructorId,
          },
        });
      },
      { isolationLevel: "Serializable" }
    );
  } catch (err) {
    if (err instanceof TRPCError) throw err;
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2034" || code === "P2002") {
      throw new TRPCError({ code: "CONFLICT", message: "Another change to the course order happened at the same time; try again" });
    }
    throw err;
  }
}
