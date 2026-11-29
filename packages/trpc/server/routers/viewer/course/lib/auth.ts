import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { CoursePhase } from "@calcom/prisma/enums";

export async function getMembership(cohortId: number, userId: number) {
  return prisma.courseMembership.findFirst({
    where: { cohortId, userId },
  });
}

export async function requireMembership(cohortId: number, userId: number) {
  const membership = await getMembership(cohortId, userId);
  if (!membership) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this cohort" });
  }
  return membership;
}

export async function requireInstructor(cohortId: number, userId: number) {
  const membership = await requireMembership(cohortId, userId);
  if (membership.role !== "INSTRUCTOR") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only instructors can do this" });
  }
  return membership;
}

// A phase accepts availability only while it is open (YC, 29 Nov 2026:
// phases open as batches and independently). A phase with no
// CoursePhaseOpening row is closed.
export async function requirePhaseOpen(cohortId: number, phase: CoursePhase) {
  const opening = await prisma.coursePhaseOpening.findUnique({
    where: { cohortId_phase: { cohortId, phase } },
  });
  if (!opening) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This phase is not open for availability yet",
    });
  }
  return opening;
}

// The round row carries the current revision for a phase; it is created
// lazily on first use. upsert, not find-then-create, so concurrent first
// submissions cannot race (Prisma P2002 on the unique pair resolves to the
// existing row).
export async function getOrCreateRound(
  cohortId: number,
  phase: CoursePhase,
  db: Pick<typeof prisma, "phaseSchedulingRound"> = prisma
) {
  return db.phaseSchedulingRound.upsert({
    where: { cohortId_phase: { cohortId, phase } },
    create: { cohortId, phase },
    update: {},
  });
}
