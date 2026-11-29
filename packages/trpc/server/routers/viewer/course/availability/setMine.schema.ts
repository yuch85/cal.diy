import { z } from "zod";

export const ZSetMineInputSchema = z.object({
  cohortId: z.number().int(),
  phase: z.enum(["BASIC", "ADVANCED"]),
  // (date, AM|PM) pairs. AM = 10:00-11:30, PM = 15:00-16:30 cohort
  // timezone. Marking both on one date says either block works; the two
  // marks are alternatives, never consent to two sessions that day.
  marks: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        slot: z.enum(["AM", "PM"]),
      })
    )
    .max(200),
});
export type TSetMineInputSchema = z.infer<typeof ZSetMineInputSchema>;
