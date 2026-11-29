import { z } from "zod";

export const ZUpdateParticipantInputSchema = z.object({
  cohortId: z.number().int(),
  membershipId: z.number().int(),
  displayName: z.string().min(1).optional(),
  // Set or correct the notice-contact email; null clears it. Empty
  // string is rejected so "cleared" is never ambiguous with "unset".
  email: z.string().email().nullable().optional(),
});
export type TUpdateParticipantInputSchema = z.infer<typeof ZUpdateParticipantInputSchema>;
