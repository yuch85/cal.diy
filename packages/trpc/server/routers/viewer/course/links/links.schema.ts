import { z } from "zod";

export const ZIssueLinksInputSchema = z.object({
  cohortId: z.number().int(),
  // Optional expiry for newly issued links (ISO date-time). Existing active
  // links are never rotated by this procedure.
  expiresAt: z.string().datetime().optional(),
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
