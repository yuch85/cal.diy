import { z } from "zod";

export const ZIssueLinksInputSchema = z.object({
  cohortId: z.number().int(),
  // Optional expiry for newly issued links (ISO date-time). Existing active
  // links are never rotated by this procedure.
  expiresAt: z.string().datetime().optional(),
  // One participant only. Without replace, a participant who already has an
  // active link is reported as alreadyActive and nothing changes. With
  // replace, the current active links are revoked and one new link is issued
  // in the same transaction; replace without a membershipId is ignored (identity and recorded availability persist).
  membershipId: z.number().int().optional(),
  replace: z.boolean().optional(),
});

export type TIssueLinksInputSchema = z.infer<typeof ZIssueLinksInputSchema>;

export const ZRevokeLinkInputSchema = z.object({
  linkId: z.number().int(),
});

export type TRevokeLinkInputSchema = z.infer<typeof ZRevokeLinkInputSchema>;

export const ZListLinksInputSchema = z.object({
  cohortId: z.number().int(),
});

export type TListLinksInputSchema = z.infer<typeof ZListLinksInputSchema>;
