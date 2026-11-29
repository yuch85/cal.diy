import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TAddParticipantsInputSchema } from "./addParticipants.schema";

type AddParticipantsOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TAddParticipantsInputSchema;
};

// Add account-less participants (students/observers) to a cohort. Each
// gets a durable CourseMembership with no Cal account; their personal
// link is issued separately (links.issue). Dedupe: an account-less
// membership with the same lowercased email and role in this cohort is
// returned, not duplicated. Participants with no email are always
// created (name-only identity, deduped only by the link the instructor
// hands out).
export const addParticipantsHandler = async ({ ctx, input }: AddParticipantsOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);

  const created: { membershipId: number; displayName: string; role: string }[] = [];
  const existing: { membershipId: number; displayName: string; role: string }[] = [];

  for (const p of input.participants) {
    const email = p.email?.toLowerCase() ?? null;
    if (email) {
      const found = await prisma.courseMembership.findFirst({
        where: { cohortId: input.cohortId, email, role: p.role },
      });
      if (found) {
        existing.push({ membershipId: found.id, displayName: found.displayName, role: found.role });
        continue;
      }
    }
    try {
      const m = await prisma.courseMembership.create({
        data: { cohortId: input.cohortId, displayName: p.displayName, email, role: p.role },
      });
      created.push({ membershipId: m.id, displayName: m.displayName, role: m.role });
    } catch (e) {
      // Unique (cohortId, email, role): a concurrent add won the race -
      // return the existing membership, never a duplicate.
      if (email && (e as { code?: string }).code === "P2002") {
        const found = await prisma.courseMembership.findFirst({
          where: { cohortId: input.cohortId, email, role: p.role },
        });
        if (found) {
          existing.push({ membershipId: found.id, displayName: found.displayName, role: found.role });
          continue;
        }
      }
      throw e;
    }
  }

  return { created, existing };
};
