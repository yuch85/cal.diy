import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";

import { hashParticipantToken } from "../../viewer/course/lib/tokens";

// Resolve a participant-link bearer token to its durable membership.
// Same rules everywhere the token is used: unknown, revoked or expired
// links are rejected indistinguishably so link validity is not
// enumerable. lastUsedAt is recorded for audit.
export async function resolveParticipantLink(token: string) {
  const tokenHash = hashParticipantToken(token);
  const link = await prisma.courseParticipantLink.findUnique({
    where: { tokenHash },
    include: { membership: true },
  });
  if (!link || link.revokedAt !== null || (link.expiresAt !== null && link.expiresAt < new Date())) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "This link is invalid or has expired" });
  }
  await prisma.courseParticipantLink.update({
    where: { id: link.id },
    data: { lastUsedAt: new Date() },
  });
  return link;
}
