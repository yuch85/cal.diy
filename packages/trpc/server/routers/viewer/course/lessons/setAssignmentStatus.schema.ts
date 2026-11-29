import { z } from "zod";

export const ZSetAssignmentStatusInputSchema = z.object({
  lessonId: z.number().int(),
  // Instructor-controlled lifecycle of the scheduled session:
  // SCHEDULED (re-flowed by reschedule rounds), HELD (delivered,
  // history), CANCELLED (history, slot freed). Fully reversible - a
  // mis-marked lesson is corrected by setting the status again.
  status: z.enum(["SCHEDULED", "HELD", "CANCELLED"]),
});

export type TSetAssignmentStatusInputSchema = z.infer<typeof ZSetAssignmentStatusInputSchema>;
