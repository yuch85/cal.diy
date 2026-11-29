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

// The schedule row carries the current revision; it is created lazily on
// first use so lessons are schedulable as soon as they exist.
export async function getOrCreateSchedule(lessonId: number) {
  const existing = await prisma.lessonSchedule.findUnique({ where: { lessonId } });
  if (existing) return existing;
  return prisma.lessonSchedule.create({ data: { lessonId } });
}

// A lesson accepts availability only while its phase is open (YC, 29 Nov
// 2026: phases open as batches - "Ok basic phase dates now available for
// booking" - and Advanced opens independently later). A phase with no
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
