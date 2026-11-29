import { z } from "zod";

export const ZSetOfferedDatesInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  // The instructor-defined universe of dates this phase can be
  // scheduled on (YYYY-MM-DD cohort wall-clock, working days only).
  // Replaces the phase's offered set.
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(200),
});
export type TSetOfferedDatesInputSchema = z.infer<typeof ZSetOfferedDatesInputSchema>;
