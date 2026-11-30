import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import { generateParticipantToken } from "../lib/tokens";
import type { TIssueLinksInputSchema } from "./links.schema";

type IssueLinksOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TIssueLinksInputSchema;
};

// Issue participant links for every membership of the cohort that has no
// active link. The raw token is returned exactly once, here; only its hash
// is stored. Existing active links are untouched (their tokens are not
// recoverable by design). Distribution to participants is a separate,
// user-approved step - this procedure only creates the records.
export const issueLinksHandler = async ({ ctx, input }: IssueLinksOptions) => {
  await requireInstructor(input.cohortId, ctx.user.id);

  const now = new Date();
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;

  if (input.membershipId !== undefined) return issueForOne(input, now, expiresAt);

  const memberships = await prisma.courseMembership.findMany({
    where: { cohortId: input.cohortId },
    include: {
      participantLinks: {
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      },
    },
    orderBy: { id: "asc" },
  });

  const issued: { membershipId: number; displayName: string; role: string; token: string }[] = [];
  const alreadyActive: { membershipId: number; displayName: string; role: string }[] = [];

  for (const m of memberships) {
    if (m.participantLinks.length > 0) {
      alreadyActive.push({ membershipId: m.id, displayName: m.displayName, role: m.role });
      continue;
    }
    const { token, tokenHash } = generateParticipantToken();
    await prisma.courseParticipantLink.create({
      data: { membershipId: m.id, tokenHash, expiresAt },
    });
    issued.push({ membershipId: m.id, displayName: m.displayName, role: m.role, token });
  }

  return { issued, alreadyActive };
};

// Per-participant issue/replace (the instructor console's "Personal link"
// button and the same call for an instructor's agent). Instructor memberships
// never get a personal link (instructors sign in). Nothing is emailed: the
// token is returned once, to the caller, and stored only as a hash.
async function issueForOne(
  input: TIssueLinksInputSchema,
  now: Date,
  expiresAt: Date | null
) {
  const m = await prisma.courseMembership.findFirst({
    where: { id: input.membershipId, cohortId: input.cohortId },
    include: {
      participantLinks: {
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      },
    },
  });
  if (!m) throw new TRPCError({ code: "NOT_FOUND", message: "Participant not found in this cohort" });
  if (m.role === "INSTRUCTOR") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Instructors sign in; they have no personal link" });
  }
  if (m.participantLinks.length > 0 && !input.replace) {
    return { issued: [], alreadyActive: [{ membershipId: m.id, displayName: m.displayName, role: m.role }] };
  }
  const { token, tokenHash } = generateParticipantToken();
  await prisma.$transaction([
    prisma.courseParticipantLink.updateMany({
      where: { membershipId: m.id, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.courseParticipantLink.create({ data: { membershipId: m.id, tokenHash, expiresAt } }),
  ]);
  return {
    issued: [{ membershipId: m.id, displayName: m.displayName, role: m.role, token }],
    alreadyActive: [],
  };
}
