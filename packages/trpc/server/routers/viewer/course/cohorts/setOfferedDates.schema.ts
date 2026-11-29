import { z } from "zod";

export const ZSetOfferedDatesInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  // The instructor-defined universe of dates this phase can be
  // scheduled on (YYYY-MM-DD cohort wall-clock, working days only).
  // Replaces the phase's offered set. A defined set is never empty:
  // an empty array is rejected so "defined but empty" can never be
  // mistaken for "undefined" downstream (main, 29 Nov 2026). Pass
  // clear: true to explicitly remove the set and return the phase to
  // the provisional window.
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(200).optional(),
  clear: z.boolean().optional(),
});

export type TSetOfferedDatesInputSchema = z.infer<typeof ZSetOfferedDatesInputSchema>;
