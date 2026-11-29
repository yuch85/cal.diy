import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TUpdateParticipantInputSchema } from "./updateParticipant.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

// Instructor corrects a participant's display name or notice-contact
// email (YC, 29 Nov 2026: "a form for you to add or correct their
// details"). Only account-less memberships are editable here - an
// account-linked participant's identity belongs to their Cal account.
// Changing the email clears its confirmation: a corrected address is
// unconfirmed until the participant confirms it on their own portal,
// so a typo fix can never silently inherit the old address's OK.
export const updateParticipantHandler = async ({ ctx, input }: Ctx & { input: TUpdateParticipantInputSchema }) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const membership = await prisma.courseMembership.findUnique({ where: { id: input.membershipId } });
  if (!membership || membership.cohortId !== input.cohortId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Participant not found in this cohort" });
  }
  if (membership.userId !== null) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This participant is linked to a Cal account; their details belong to that account",
    });
  }
  const email = input.email === undefined ? undefined : input.email === null ? null : input.email.toLowerCase();
  if (email) {
    const clash = await prisma.courseMembership.findFirst({
      where: { cohortId: input.cohortId, email, role: membership.role, NOT: { id: membership.id } },
    });
    if (clash) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `Another ${membership.role.toLowerCase()} in this cohort already uses this email`,
      });
    }
  }
  const emailChanged = email !== undefined && email !== membership.email;
  const updated = await prisma.courseMembership.update({
    where: { id: membership.id },
    data: {
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(emailChanged ? { emailConfirmedAt: null } : {}),
    },
  });
  return {
    membershipId: updated.id,
    displayName: updated.displayName,
    email: updated.email,
    emailConfirmed: updated.emailConfirmedAt !== null,
  };
};
