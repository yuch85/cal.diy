import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireMembership } from "../lib/auth";
import { getDashboardForMembership } from "../lib/getDashboardForMembership";
import type { TMyDashboardInputSchema } from "./myDashboard.schema";

type MyDashboardOptions = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TMyDashboardInputSchema;
};

// Session-authed dashboard for account-linked memberships. The
// participant-link flow resolves the membership from the bearer token and
// calls the same getDashboardForMembership, so both entries return
// identical data and isolation rules.
export const myDashboardHandler = async ({ ctx, input }: MyDashboardOptions) => {
  const membership = await requireMembership(input.cohortId, ctx.user.id);
  return getDashboardForMembership(input.cohortId, membership.id);
};
