import { TRPCError } from "@trpc/server";

import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { getOrCreateRound, requireInstructor, requireMembership, requirePhaseOpen } from "../lib/auth";
import { nowInCohort } from "../lib/cohortTime";
import { isWorkingDay } from "../lib/sgHolidays";

// A proposal belongs to the round revision it was made under. A
// reschedule bumps the revision and opens a fresh re-poll; proposals and
// responses from older revisions are stale and must be re-made against
// the new date set (review finding, 29 Nov 2026).
async function requireProposalCurrent(proposal: { cohortId: number; phase: "BASIC" | "ADVANCED"; revision: number }) {
  const round = await getOrCreateRound(proposal.cohortId, proposal.phase);
  if (round.revision !== proposal.revision) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This proposal is from an earlier scheduling round; make a fresh proposal against the current dates",
    });
  }
}
import type {
  TDecideProposalInputSchema,
  TProposeTimeInputSchema,
  TRespondToProposalInputSchema,
} from "./rounds.schema";

type Ctx = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
};

function toDbTime(time: string): Date {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.UTC(1970, 0, 1, h, m));
}

// Custom earlier/later session times (YC, 29 Nov 2026): AM/PM are
// defaults, not hard limits. A proposal is only a proposal - it becomes
// schedulable only when every compulsory attendee (students + instructor)
// has explicitly answered available=true for the exact proposed time AND
// the instructor accepts. An AM/PM tick never counts as agreement.
export const proposeTimeHandler = async ({ ctx, input }: Ctx & { input: TProposeTimeInputSchema }) => {
  const membership = await requireMembership(input.cohortId, ctx.user.id);
  await requirePhaseOpen(input.cohortId, input.phase);
  if (input.startTime >= input.endTime) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "startTime must be before endTime" });
  }
  // The proposed session must start in the FUTURE, evaluated in the
  // cohort's timezone (review finding, 29 Nov 2026: past-date
  // proposals were reachable).
  const [sh, sm] = input.startTime.split(":").map(Number);
  const now = await nowInCohort(input.cohortId);
  if (input.date < now.date || (input.date === now.date && sh * 60 + sm <= now.minutes)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `The proposed session must start in the future (cohort timezone ${now.timezone})`,
    });
  }
  // Working days only, and within the instructor-defined offered set
  // when one exists (review findings, 29 Nov 2026: weekend and
  // never-offered dates were proposable; once accepted they joined the
  // common pool regardless of the set).
  if (!isWorkingDay(input.date)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${input.date} is not a working day (Mon-Fri except Singapore public holidays)`,
    });
  }
  const offeredRows = await prisma.phaseOfferedDate.findMany({
    where: { cohortId: input.cohortId, phase: input.phase },
    select: { date: true },
  });
  if (offeredRows.length > 0 && !offeredRows.some((o) => o.date.toISOString().slice(0, 10) === input.date)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${input.date} is not in the instructor's offered dates for this phase`,
    });
  }
  const round = await prisma.phaseSchedulingRound.findUnique({
    where: { cohortId_phase: { cohortId: input.cohortId, phase: input.phase } },
  });
  const [y, m, d] = input.date.split("-").map(Number);
  return prisma.phaseTimeProposal.create({
    data: {
      cohortId: input.cohortId,
      phase: input.phase,
      membershipId: membership.id,
      revision: round?.revision ?? 1,
      date: new Date(Date.UTC(y, m - 1, d)),
      startTime: toDbTime(input.startTime),
      endTime: toDbTime(input.endTime),
    },
  });
};

export const respondToProposalHandler = async ({
  ctx,
  input,
}: Ctx & { input: TRespondToProposalInputSchema }) => {
  const proposal = await prisma.phaseTimeProposal.findUnique({ where: { id: input.proposalId } });
  if (!proposal) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Proposal not found" });
  }
  const membership = await requireMembership(proposal.cohortId, ctx.user.id);
  if (proposal.state !== "PROPOSED") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This proposal is no longer open" });
  }
  await requireProposalCurrent(proposal);
  return prisma.phaseTimeProposalResponse.upsert({
    where: { proposalId_membershipId: { proposalId: input.proposalId, membershipId: membership.id } },
    create: { proposalId: input.proposalId, membershipId: membership.id, available: input.available },
    update: { available: input.available },
  });
};

// Instructor accepts or declines; the proposer (or instructor) withdraws.
// Acceptance is blocked until every compulsory attendee of the cohort has
// answered available=true on this exact proposal.
export const decideProposalHandler = async ({ ctx, input }: Ctx & { input: TDecideProposalInputSchema }) => {
  const proposal = await prisma.phaseTimeProposal.findUnique({ where: { id: input.proposalId } });
  if (!proposal) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Proposal not found" });
  }
  if (proposal.state !== "PROPOSED") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "This proposal is no longer open" });
  }
  await requireProposalCurrent(proposal);

  if (input.decision === "WITHDRAWN") {
    const membership = await requireMembership(proposal.cohortId, ctx.user.id);
    if (membership.id !== proposal.membershipId && membership.role !== "INSTRUCTOR") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Only the proposer or an instructor can withdraw" });
    }
  } else {
    await requireInstructor(proposal.cohortId, ctx.user.id);
  }

  if (input.decision === "ACCEPTED") {
    const compulsory = await prisma.courseMembership.findMany({
      where: { cohortId: proposal.cohortId, role: { in: ["STUDENT", "INSTRUCTOR"] } },
      select: { id: true },
    });
    const yeses = await prisma.phaseTimeProposalResponse.findMany({
      where: {
        proposalId: proposal.id,
        membershipId: { in: compulsory.map((c) => c.id) },
        available: true,
      },
      select: { membershipId: true },
    });
    if (yeses.length < compulsory.length) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Waiting on availability: ${yeses.length}/${compulsory.length} compulsory attendees confirmed this exact time`,
      });
    }
  }

  return prisma.phaseTimeProposal.update({
    where: { id: proposal.id },
    data: { state: input.decision },
  });
};
