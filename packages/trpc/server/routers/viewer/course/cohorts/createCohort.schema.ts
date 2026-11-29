import { z } from "zod";

export const ZCreateCohortInputSchema = z.object({
  name: z.string().min(1).max(100),
  // IANA timezone; all course dates/times are wall-clock in this timezone.
  timezone: z.string().max(64).optional(),
});

export type TCreateCohortInputSchema = z.infer<typeof ZCreateCohortInputSchema>;
