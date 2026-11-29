import { prisma } from "@calcom/prisma";
import type { TrpcSessionUser } from "@calcom/trpc/server/types";

import { requireInstructor } from "../lib/auth";
import { renderNoticeEmail, type NoticePayload } from "../lib/notify";
import type { TPreviewNoticesInputSchema } from "./previewNotices.schema";

type Options = {
  ctx: {
    user: NonNullable<TrpcSessionUser>;
  };
  input: TPreviewNoticesInputSchema;
};

// Instructor-only wording review: renders each PENDING notice of the
// cohort exactly as the dispatcher would send it, except the personal
// link is shown as a placeholder (links are minted per recipient only at
// actual send). Nothing is sent, nothing is minted, nothing is mutated -
// this exists so the email wording can be reviewed and approved before
// any dispatch is ever wired.
export const previewNoticesHandler = async ({ ctx, input }: Options) => {
  await requireInstructor(input.cohortId, ctx.user.id);
  const rows = await prisma.courseOutboxNotice.findMany({
    where: { cohortId: input.cohortId, status: "PENDING" },
    orderBy: { id: "asc" },
    take: 100,
    include: {
      membership: { select: { displayName: true, email: true } },
      cohort: { select: { name: true, timezone: true } },
    },
  });
  return rows.map((r) => {
    const msg = renderNoticeEmail(r.kind, r.payload as NoticePayload, {
      recipientName: r.membership.displayName,
      cohortName: r.cohort.name,
      timezone: r.cohort.timezone,
      link: "<personal link issued at send time>",
    });
    return {
      noticeId: r.id,
      kind: r.kind,
      to: r.membership.email,
      recipientName: r.membership.displayName,
      subject: msg.subject,
      text: msg.text,
    };
  });
};
