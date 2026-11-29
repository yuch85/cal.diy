import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TRevokeLinkInputSchema } from "./links.schema";

type RevokeLinkOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TRevokeLinkInputSchema;
};

// Revocation never touches the membership or its recorded availability:
// identity and responses persist across link revocation/replacement.
export const revokeLinkHandler = async ({ ctx, input }: RevokeLinkOptions) => {
  const link = await prisma.courseParticipantLink.findUnique({
    where: { id: input.linkId },
    include: { membership: true },
  });
  if (!link) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Link not found" });
  }
  await requireInstructor(link.membership.cohortId, ctx.user.id);

  if (link.revokedAt) {
    return { linkId: link.id, revokedAt: link.revokedAt };
  }

  return prisma.courseParticipantLink.update({
    where: { id: link.id },
    data: { revokedAt: new Date() },
    select: { id: true, revokedAt: true },
  });
};
