import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import type { TListLinksInputSchema } from "./links.schema";

type ListLinksOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TListLinksInputSchema;
};

// Link status per membership. Never returns tokens or token hashes.
export const listLinksHandler = async ({ ctx, input }: ListLinksOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);

  const now = new Date();
  const memberships = await prisma.courseMembership.findMany({
    where: { cohortId: input.cohortId },
    include: { participantLinks: { orderBy: { id: "desc" } } },
    orderBy: { id: "asc" },
  });

  return memberships.map((m) => ({
    membershipId: m.id,
    displayName: m.displayName,
    role: m.role,
    links: m.participantLinks.map((l) => ({
      linkId: l.id,
      status: l.revokedAt ? "revoked" : l.expiresAt && l.expiresAt <= now ? "expired" : "active",
      expiresAt: l.expiresAt,
      revokedAt: l.revokedAt,
      lastUsedAt: l.lastUsedAt,
      createdAt: l.createdAt,
    })),
  }));
};
