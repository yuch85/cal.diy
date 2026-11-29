import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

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
