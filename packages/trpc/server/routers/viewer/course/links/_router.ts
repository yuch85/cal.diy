import authedProcedure from "../../../../procedures/authedProcedure";
import { router } from "../../../../trpc";

import { ZIssueLinksInputSchema, ZListLinksInputSchema, ZRevokeLinkInputSchema } from "./links.schema";

export const linksRouter = router({
  issue: authedProcedure.input(ZIssueLinksInputSchema).mutation(async ({ ctx, input }) => {
    const { issueLinksHandler } = await import("./issueLinks.handler");
    return issueLinksHandler({ ctx, input });
  }),

  list: authedProcedure.input(ZListLinksInputSchema).query(async ({ ctx, input }) => {
    const { listLinksHandler } = await import("./listLinks.handler");
    return listLinksHandler({ ctx, input });
  }),

  revoke: authedProcedure.input(ZRevokeLinkInputSchema).mutation(async ({ ctx, input }) => {
    const { revokeLinkHandler } = await import("./revokeLink.handler");
    return revokeLinkHandler({ ctx, input });
  }),
});
